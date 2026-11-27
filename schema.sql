-- 1. 유저 정보 (골드 포함)
CREATE TABLE IF NOT EXISTS players (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    username TEXT UNIQUE NOT NULL,
    gold BIGINT NOT NULL DEFAULT 100 CHECK (gold >= 0),
    created_at TIMESTAMPTZ DEFAULT now()
);

-- 2. 아이템 마스터 테이블
CREATE TABLE IF NOT EXISTS items (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    type TEXT NOT NULL, -- 'material', 'equipment'
    description TEXT
);

INSERT INTO items (id, name, type, description) VALUES
    ('slime_gel', '슬라임 젤', 'material', '말랑말랑한 제작 재료'),
    ('iron_ore', '철광석', 'material', '단단한 광물 재료'),
    ('slime_sword', '슬라임 검', 'equipment', '슬라임 젤과 철로 만든 검')
ON CONFLICT (id) DO NOTHING;

-- 3. 유저 인벤토리
CREATE TABLE IF NOT EXISTS inventory (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    player_id UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    item_id TEXT NOT NULL REFERENCES items(id),
    quantity INT NOT NULL DEFAULT 0 CHECK (quantity >= 0),
    UNIQUE (player_id, item_id)
);

-- 4. 제작 레시피 테이블
CREATE TABLE IF NOT EXISTS crafting_recipes (
    id TEXT PRIMARY KEY,
    result_item_id TEXT NOT NULL REFERENCES items(id),
    result_qty INT NOT NULL DEFAULT 1,
    ingredients JSONB NOT NULL -- [{"item_id": "slime_gel", "qty": 3}, ...]
);

INSERT INTO crafting_recipes (id, result_item_id, result_qty, ingredients) VALUES
    ('recipe_slime_sword', 'slime_sword', 1, '[{"item_id": "slime_gel", "qty": 3}, {"item_id": "iron_ore", "qty": 1}]')
ON CONFLICT (id) DO NOTHING;

-- 5. 거래소(경매장) 매물 테이블
CREATE TABLE IF NOT EXISTS market_listings (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    seller_id UUID NOT NULL REFERENCES players(id),
    buyer_id UUID REFERENCES players(id),
    item_id TEXT NOT NULL REFERENCES items(id),
    quantity INT NOT NULL CHECK (quantity > 0),
    total_price BIGINT NOT NULL CHECK (total_price > 0),
    status TEXT NOT NULL DEFAULT 'active', -- 'active', 'sold', 'cancelled'
    created_at TIMESTAMPTZ DEFAULT now()
);

-- [RPC 1] 사냥 보상 지급 (서버 전용)
CREATE OR REPLACE FUNCTION grant_loot(
    p_player_id UUID,
    p_gold INT,
    p_item_id TEXT DEFAULT NULL,
    p_qty INT DEFAULT 0
) RETURNS VOID AS $$
BEGIN
    UPDATE players SET gold = gold + p_gold WHERE id = p_player_id;

    IF p_item_id IS NOT NULL AND p_qty > 0 THEN
        INSERT INTO inventory (player_id, item_id, quantity)
        VALUES (p_player_id, p_item_id, p_qty)
        ON CONFLICT (player_id, item_id)
        DO UPDATE SET quantity = inventory.quantity + EXCLUDED.quantity;
    END IF;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- [RPC 2] 안전한 아이템 제작 트랜잭션
CREATE OR REPLACE FUNCTION craft_item(
    p_player_id UUID,
    p_recipe_id TEXT
) RETURNS TEXT AS $$
DECLARE
    v_recipe RECORD;
    v_ing JSONB;
    v_req_id TEXT;
    v_req_qty INT;
    v_cur_qty INT;
BEGIN
    SELECT * INTO v_recipe FROM crafting_recipes WHERE id = p_recipe_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION '존재하지 않는 레시피입니다.';
    END IF;

    -- 필요한 재료 확인 및 차감
    FOR v_ing IN SELECT * FROM jsonb_array_elements(v_recipe.ingredients)
    LOOP
        v_req_id := v_ing->>'item_id';
        v_req_qty := (v_ing->>'qty')::INT;

        SELECT quantity INTO v_cur_qty FROM inventory
        WHERE player_id = p_player_id AND item_id = v_req_id
        FOR UPDATE;

        IF v_cur_qty IS NULL OR v_cur_qty < v_req_qty THEN
            RAISE EXCEPTION '재료(%)가 부족합니다.', v_req_id;
        END IF;

        UPDATE inventory
        SET quantity = quantity - v_req_qty
        WHERE player_id = p_player_id AND item_id = v_req_id;
    END LOOP;

    -- 결과 아이템 지급
    INSERT INTO inventory (player_id, item_id, quantity)
    VALUES (p_player_id, v_recipe.result_item_id, v_recipe.result_qty)
    ON CONFLICT (player_id, item_id)
    DO UPDATE SET quantity = inventory.quantity + EXCLUDED.quantity;

    RETURN v_recipe.result_item_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- [RPC 3] 거래소 물품 등록
CREATE OR REPLACE FUNCTION list_item_on_market(
    p_seller_id UUID,
    p_item_id TEXT,
    p_qty INT,
    p_total_price BIGINT
) RETURNS UUID AS $$
DECLARE
    v_cur_qty INT;
    v_listing_id UUID;
BEGIN
    IF p_qty <= 0 OR p_total_price <= 0 THEN
        RAISE EXCEPTION '수량과 가격은 1 이상이어야 합니다.';
    END IF;

    SELECT quantity INTO v_cur_qty FROM inventory
    WHERE player_id = p_seller_id AND item_id = p_item_id
    FOR UPDATE;

    IF v_cur_qty IS NULL OR v_cur_qty < p_qty THEN
        RAISE EXCEPTION '보유 수량이 부족합니다.';
    END IF;

    UPDATE inventory
    SET quantity = quantity - p_qty
    WHERE player_id = p_seller_id AND item_id = p_item_id;

    INSERT INTO market_listings (seller_id, item_id, quantity, total_price)
    VALUES (p_seller_id, p_item_id, p_qty, p_total_price)
    RETURNING id INTO v_listing_id;

    RETURN v_listing_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- [RPC 4] 거래소 물품 구매 (원자적 처리)
CREATE OR REPLACE FUNCTION buy_market_item(
    p_buyer_id UUID,
    p_listing_id UUID
) RETURNS VOID AS $$
DECLARE
    v_listing RECORD;
    v_updated_gold BIGINT;
BEGIN
    SELECT * INTO v_listing FROM market_listings
    WHERE id = p_listing_id
    FOR UPDATE;

    IF NOT FOUND OR v_listing.status <> 'active' THEN
        RAISE EXCEPTION '이미 판매되었거나 존재하지 않는 매물입니다.';
    END IF;

    IF v_listing.seller_id = p_buyer_id THEN
        RAISE EXCEPTION '본인이 등록한 물품은 구매할 수 없습니다.';
    END IF;

    -- 구매자 골드 검증 및 차감
    UPDATE players
    SET gold = gold - v_listing.total_price
    WHERE id = p_buyer_id AND gold >= v_listing.total_price
    RETURNING gold INTO v_updated_gold;

    IF NOT FOUND THEN
        RAISE EXCEPTION '골드가 부족합니다.';
    END IF;

    -- 판매자 골드 지급
    UPDATE players
    SET gold = gold + v_listing.total_price
    WHERE id = v_listing.seller_id;

    -- 구매자 인벤토리에 아이템 지급
    INSERT INTO inventory (player_id, item_id, quantity)
    VALUES (p_buyer_id, v_listing.item_id, v_listing.quantity)
    ON CONFLICT (player_id, item_id)
    DO UPDATE SET quantity = inventory.quantity + EXCLUDED.quantity;

    -- 거래소 상태 변경
    UPDATE market_listings
    SET status = 'sold', buyer_id = p_buyer_id
    WHERE id = p_listing_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;