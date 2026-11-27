import asyncio
import math
import os
import random
import time
import uuid
from contextlib import asynccontextmanager
from typing import Dict

import httpx
from dotenv import load_dotenv
from fastapi import Depends, FastAPI, Header, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from supabase import AsyncClient, acreate_client

load_dotenv()

SUPABASE_URL = os.getenv("SUPABASE_URL", "").rstrip("/")
SUPABASE_KEY = os.getenv("SUPABASE_KEY", "")

MAP_WIDTH = 800
MAP_HEIGHT = 500
BASE_ATK = 15
BASE_MAX_HP = 100
BASE_SPEED = 175.0
TICK_RATE = 20

JOB_CONFIGS = {
    "novice":  {"name": "모험가", "atk_mult": 1.00, "hp_mult": 1.00, "hp_flat": 0,  "spd_bonus": 0.0,  "crit": 0.05, "crit_mult": 1.5, "dmg_reduce": 0.0,  "atk_cd": 0.35},
    "warrior": {"name": "전사",   "atk_mult": 1.15, "hp_mult": 1.30, "hp_flat": 40, "spd_bonus": 5.0,  "crit": 0.15, "crit_mult": 1.6, "dmg_reduce": 0.20, "atk_cd": 0.38},
    "mage":    {"name": "마법사", "atk_mult": 1.25, "hp_mult": 0.90, "hp_flat": 0,  "spd_bonus": 10.0, "crit": 0.18, "crit_mult": 1.75,"dmg_reduce": 0.0,  "atk_cd": 0.40},
    "archer":  {"name": "궁수",   "atk_mult": 1.05, "hp_mult": 1.00, "hp_flat": 10, "spd_bonus": 55.0, "crit": 0.35, "crit_mult": 1.80,"dmg_reduce": 0.0,  "atk_cd": 0.27},
}

ENHANCE_TABLE = {
    0: {"gold": 50,  "ore": 1, "core": 0, "rate": 0.95},
    1: {"gold": 100, "ore": 2, "core": 0, "rate": 0.85},
    2: {"gold": 160, "ore": 3, "core": 0, "rate": 0.75},
    3: {"gold": 250, "ore": 4, "core": 1, "rate": 0.60},
    4: {"gold": 400, "ore": 5, "core": 1, "rate": 0.50},
    5: {"gold": 600, "ore": 6, "core": 2, "rate": 0.40},
    6: {"gold": 900, "ore": 8, "core": 3, "rate": 0.30},
}

SHOP_ITEMS = {
    "hp_potion": {"item_id": "hp_potion", "price": 40},
}

QUESTS = {
    "quest_slime": {
        "id": "quest_slime",
        "title": "초원 슬라임 소탕",
        "target_type": "slime",
        "target_name": "초원 슬라임",
        "target_count": 5,
        "gold": 120,
        "exp": 90,
        "item_id": None,
        "item_qty": 0,
        "reward_text": "120G + 90 EXP",
    },
    "quest_golem": {
        "id": "quest_golem",
        "title": "철광산의 위협",
        "target_type": "golem",
        "target_name": "철 골렘",
        "target_count": 3,
        "gold": 280,
        "exp": 200,
        "item_id": "hp_potion",
        "item_qty": 2,
        "reward_text": "280G + 200 EXP + 체력 물약 2개",
    },
    "quest_boss": {
        "id": "quest_boss",
        "title": "고대 유적의 주인",
        "target_type": "ancient_golem",
        "target_name": "고대 골렘(보스)",
        "target_count": 1,
        "gold": 600,
        "exp": 450,
        "item_id": "golem_core",
        "item_qty": 1,
        "reward_text": "600G + 450 EXP + 골렘 핵 1개",
    },
    "quest_dragon": {
        "id": "quest_dragon",
        "title": "심연의 지배자 토벌",
        "target_type": "lava_dragon",
        "target_name": "화염드래곤(보스)",
        "target_count": 1,
        "gold": 1200,
        "exp": 900,
        "item_id": "dragon_scale",
        "item_qty": 1,
        "reward_text": "1,200G + 900 EXP + 용의 비늘 1개",
    },
}

ZONES = {
    "town": {
        "name": "평화로운 마을 & 초원",
        "theme": "town",
        "safe_x": 180,
        "npcs": [
            {"id": "merchant",   "name": "💰 상인 포포",     "x": 52,  "y": 125, "role": "shop"},
            {"id": "blacksmith", "name": "⚒️ 대장장이 토르", "x": 135, "y": 125, "role": "forge"},
            {"id": "elder",      "name": "📜 마을 장로",     "x": 52,  "y": 370, "role": "quest"},
            {"id": "job_master", "name": "🧙 전직 교관 레온", "x": 135, "y": 370, "role": "job"},
        ],
        "portals": [
            {"x": 755, "y": 250, "target_zone": "mine", "spawn_x": 105, "spawn_y": 250, "label": "어두운 철광산 →"},
        ],
        "obstacles": [
            {"x": 270, "y": 115, "w": 32, "h": 28, "type": "tree"},
            {"x": 450, "y": 385, "w": 32, "h": 28, "type": "tree"},
            {"x": 585, "y": 125, "w": 32, "h": 28, "type": "tree"},
            {"x": 320, "y": 365, "w": 32, "h": 28, "type": "tree"},
        ],
        "spawns": [
            ("slime_0", "slime", 240, 680),
            ("slime_1", "slime", 240, 680),
            ("slime_2", "slime", 240, 680),
            ("slime_3", "slime", 240, 680),
        ],
    },
    "mine": {
        "name": "어두운 철광산",
        "theme": "mine",
        "safe_x": 0,
        "npcs": [],
        "portals": [
            {"x": 45,  "y": 250, "target_zone": "town",  "spawn_x": 695, "spawn_y": 250, "label": "← 마을 초원"},
            {"x": 755, "y": 250, "target_zone": "ruins", "spawn_x": 105, "spawn_y": 250, "label": "고대 유적지 →"},
        ],
        "obstacles": [
            {"x": 250, "y": 130, "w": 34, "h": 30, "type": "crystal"},
            {"x": 380, "y": 370, "w": 34, "h": 30, "type": "crystal"},
            {"x": 540, "y": 135, "w": 34, "h": 30, "type": "crystal"},
            {"x": 620, "y": 365, "w": 34, "h": 30, "type": "crystal"},
        ],
        "spawns": [
            ("bat_0", "bat", 140, 660),
            ("bat_1", "bat", 140, 660),
            ("bat_2", "bat", 140, 660),
            ("golem_0", "golem", 220, 680),
            ("golem_1", "golem", 220, 680),
            ("golem_2", "golem", 220, 680),
        ],
    },
    "ruins": {
        "name": "고대 유적지",
        "theme": "ruins",
        "safe_x": 0,
        "npcs": [],
        "portals": [
            {"x": 45,  "y": 250, "target_zone": "mine",  "spawn_x": 695, "spawn_y": 250, "label": "← 어두운 철광산"},
            {"x": 755, "y": 250, "target_zone": "abyss", "spawn_x": 105, "spawn_y": 250, "label": "심연의 용암 동굴 →"},
        ],
        "obstacles": [
            {"x": 240, "y": 130, "w": 30, "h": 32, "type": "pillar"},
            {"x": 240, "y": 370, "w": 30, "h": 32, "type": "pillar"},
            {"x": 500, "y": 120, "w": 30, "h": 32, "type": "pillar"},
            {"x": 500, "y": 380, "w": 30, "h": 32, "type": "pillar"},
        ],
        "spawns": [
            ("ruin_golem_0", "golem", 180, 560),
            ("ruin_golem_1", "golem", 180, 560),
            ("ruin_bat_0", "bat", 180, 620),
            ("ancient_0", "ancient_golem", 540, 680),
        ],
    },
    "abyss": {
        "name": "심연의 용암 동굴",
        "theme": "abyss",
        "safe_x": 0,
        "npcs": [],
        "portals": [
            {"x": 45, "y": 250, "target_zone": "ruins", "spawn_x": 695, "spawn_y": 250, "label": "← 고대 유적지"},
        ],
        "obstacles": [
            {"x": 230, "y": 125, "w": 34, "h": 30, "type": "lava_rock"},
            {"x": 370, "y": 375, "w": 34, "h": 30, "type": "lava_rock"},
            {"x": 510, "y": 130, "w": 34, "h": 30, "type": "lava_rock"},
            {"x": 620, "y": 370, "w": 34, "h": 30, "type": "lava_rock"},
        ],
        "spawns": [
            ("imp_0", "fire_imp", 170, 560),
            ("imp_1", "fire_imp", 170, 560),
            ("knight_0", "obsidian_knight", 260, 620),
            ("knight_1", "obsidian_knight", 260, 620),
            ("dragon_0", "lava_dragon", 580, 730),
        ],
    },
}

MONSTER_TEMPLATES = {
    "slime": {
        "name": "초원 슬라임", "hp": 45, "atk": 7, "exp": 24, "speed": 42.0, "respawn": 3.0, "flying": False,
        "zone_label": "평화로운 마을 & 초원", "drops_label": "슬라임 젤, 약초",
    },
    "bat": {
        "name": "동굴 박쥐", "hp": 65, "atk": 12, "exp": 42, "speed": 75.0, "respawn": 3.5, "flying": True,
        "zone_label": "어두운 철광산 / 고대 유적지", "drops_label": "철광석, 약초",
    },
    "golem": {
        "name": "철 골렘", "hp": 120, "atk": 17, "exp": 85, "speed": 48.0, "respawn": 4.0, "flying": False,
        "zone_label": "어두운 철광산 / 고대 유적지", "drops_label": "철광석, 골렘 핵",
    },
    "ancient_golem": {
        "name": "고대 골렘(보스)", "hp": 280, "atk": 28, "exp": 260, "speed": 58.0, "respawn": 7.0, "flying": False,
        "zone_label": "고대 유적지", "drops_label": "골렘 핵(고확률), 철광석",
    },
    "fire_imp": {
        "name": "화염 임프", "hp": 165, "atk": 24, "exp": 135, "speed": 78.0, "respawn": 4.0, "flying": True,
        "zone_label": "심연의 용암 동굴", "drops_label": "화염 정수, 약초",
    },
    "obsidian_knight": {
        "name": "흑요석 기사", "hp": 260, "atk": 34, "exp": 215, "speed": 62.0, "respawn": 5.0, "flying": False,
        "zone_label": "심연의 용암 동굴", "drops_label": "화염 정수, 용의 비늘, 골렘 핵",
    },
    "lava_dragon": {
        "name": "화염드래곤(보스)", "hp": 550, "atk": 45, "exp": 600, "speed": 65.0, "respawn": 10.0, "flying": True,
        "zone_label": "심연의 용암 동굴", "drops_label": "용의 비늘(고확률), 화염 정수",
    },
}

supabase: AsyncClient | None = None
http_client: httpx.AsyncClient | None = None
items_cache: Dict[str, dict] = {}
connected_clients: Dict[str, WebSocket] = {}
players_state: Dict[str, dict] = {}
monsters_state: Dict[str, Dict[str, dict]] = {z: {} for z in ZONES}
projectiles_state: Dict[str, list] = {z: [] for z in ZONES}
parties_state: Dict[str, dict] = {}


def collides_obstacle(x: float, y: float, obstacles: list, radius: float = 12.0) -> bool:
    for ob in obstacles:
        if abs(x - ob["x"]) < (ob["w"] / 2 + radius) and abs(y - ob["y"]) < (ob["h"] / 2 + radius):
            return True
    return False


def move_with_dash(x: float, y: float, dx: float, dy: float, distance: float, obstacles: list) -> tuple[float, float]:
    steps = max(1, int(abs(distance) / 10))
    step_len = distance / steps
    cx, cy = x, y
    for _ in range(steps):
        nx = max(20.0, min(float(MAP_WIDTH - 20), cx + dx * step_len))
        if not collides_obstacle(nx, cy, obstacles):
            cx = nx
        ny = max(20.0, min(float(MAP_HEIGHT - 55), cy + dy * step_len))
        if not collides_obstacle(cx, ny, obstacles):
            cy = ny
    return cx, cy


def get_zone_info(zone_id: str) -> dict:
    z = ZONES[zone_id]
    return {
        "id": zone_id,
        "name": z["name"],
        "theme": z["theme"],
        "safe_x": z["safe_x"],
        "npcs": z.get("npcs", []),
        "portals": z["portals"],
        "obstacles": z["obstacles"],
    }


def get_online_users_snapshot() -> list:
    return [
        {
            "id": pid,
            "username": p["username"],
            "level": p["level"],
            "job": p["job"],
            "job_name": JOB_CONFIGS[p["job"]]["name"],
            "zone_name": ZONES[p["zone"]]["name"],
            "guild_name": p["guild_name"],
            "in_party": bool(p["party_id"]),
        }
        for pid, p in players_state.items()
    ]


def spawn_monster(zone_id: str, mid: str, mtype: str, min_x: int, max_x: int):
    tpl = MONSTER_TEMPLATES[mtype]
    obstacles = ZONES[zone_id]["obstacles"]
    x, y = float(min_x), 250.0
    for _ in range(20):
        tx = random.randint(min_x, max_x)
        ty = random.randint(60, MAP_HEIGHT - 80)
        if tpl["flying"] or not collides_obstacle(tx, ty, obstacles, radius=24):
            x, y = float(tx), float(ty)
            break

    return {
        "id": mid,
        "type": mtype,
        "name": tpl["name"],
        "min_x": min_x,
        "max_x": max_x,
        "x": x,
        "y": y,
        "hp": tpl["hp"],
        "max_hp": tpl["hp"],
        "atk": tpl["atk"],
        "exp": tpl["exp"],
        "speed": tpl["speed"],
        "flying": tpl["flying"],
        "respawn_sec": tpl["respawn"],
        "facing": "left",
        "alive": True,
        "respawn_at": 0.0,
        "next_attack": 0.0,
        "vx": 0.0,
        "vy": 0.0,
        "next_move_change": time.time() + random.uniform(1.0, 2.5),
    }


def init_monsters():
    for zone_id, z in ZONES.items():
        for mid, mtype, min_x, max_x in z["spawns"]:
            monsters_state[zone_id][mid] = spawn_monster(zone_id, mid, mtype, min_x, max_x)


def compute_stats(player_row: dict) -> dict:
    level = int(player_row.get("level", 1))
    exp = int(player_row.get("exp", 0))
    next_exp = level * 100
    w_plus = int(player_row.get("weapon_plus", 0))
    a_plus = int(player_row.get("armor_plus", 0))
    job = player_row.get("job") or "novice"
    if job not in JOB_CONFIGS:
        job = "novice"
    jcfg = JOB_CONFIGS[job]

    atk = BASE_ATK + (level - 1) * 3
    max_hp = BASE_MAX_HP + (level - 1) * 20
    speed = BASE_SPEED + min(45.0, (level - 1) * 2.0)

    w_id = player_row.get("equipped_weapon")
    a_id = player_row.get("equipped_armor")
    weapon_info = items_cache.get(w_id) if w_id else None
    armor_info = items_cache.get(a_id) if a_id else None

    if weapon_info:
        atk += weapon_info.get("atk_bonus", 0) + (w_plus * 4)
        max_hp += weapon_info.get("hp_bonus", 0)
        speed += weapon_info.get("spd_bonus", 0)
    if armor_info:
        atk += armor_info.get("atk_bonus", 0)
        max_hp += armor_info.get("hp_bonus", 0) + (a_plus * 25)
        speed += armor_info.get("spd_bonus", 0)

    # 직업 보정 적용
    atk = int(atk * jcfg["atk_mult"])
    max_hp = int(max_hp * jcfg["hp_mult"]) + jcfg["hp_flat"]
    speed += jcfg["spd_bonus"]

    return {
        "level": level,
        "exp": exp,
        "next_exp": next_exp,
        "job": job,
        "job_name": jcfg["name"],
        "atk": atk,
        "max_hp": max_hp,
        "speed": speed,
        "crit_chance": jcfg["crit"],
        "crit_mult": jcfg["crit_mult"],
        "dmg_reduce": jcfg["dmg_reduce"],
        "atk_cd": jcfg["atk_cd"],
        "equipped_weapon": w_id,
        "equipped_armor": a_id,
        "weapon_plus": w_plus,
        "armor_plus": a_plus,
        "weapon_info": weapon_info,
        "armor_info": armor_info,
        "next_weapon_enhance": ENHANCE_TABLE.get(w_plus),
        "next_armor_enhance": ENHANCE_TABLE.get(a_plus),
    }


async def get_guild_name_for_player(player_row: dict) -> str | None:
    gid = player_row.get("guild_id")
    if not gid or not supabase:
        return None
    g_res = await supabase.table("guilds").select("name").eq("id", gid).execute()
    return g_res.data[0]["name"] if g_res.data else None


async def sync_online_player_stats(player_id: str, heal_full: bool = False):
    if not supabase:
        return None
    p_res = await supabase.table("players").select("*").eq("id", player_id).single().execute()
    stats = compute_stats(p_res.data)
    g_name = await get_guild_name_for_player(p_res.data)
    p = players_state.get(player_id)
    if p:
        p["level"] = stats["level"]
        p["exp"] = stats["exp"]
        p["next_exp"] = stats["next_exp"]
        p["job"] = stats["job"]
        p["job_name"] = stats["job_name"]
        p["atk"] = stats["atk"]
        p["max_hp"] = stats["max_hp"]
        p["hp"] = stats["max_hp"] if heal_full else min(p["hp"], stats["max_hp"])
        p["speed"] = stats["speed"]
        p["crit_chance"] = stats["crit_chance"]
        p["crit_mult"] = stats["crit_mult"]
        p["dmg_reduce"] = stats["dmg_reduce"]
        p["atk_cd"] = stats["atk_cd"]
        p["equipped_weapon"] = stats["equipped_weapon"]
        p["equipped_armor"] = stats["equipped_armor"]
        p["weapon_plus"] = stats["weapon_plus"]
        p["armor_plus"] = stats["armor_plus"]
        p["guild_id"] = p_res.data.get("guild_id")
        p["guild_name"] = g_name
    return p_res.data, stats


async def process_levelup_feedback(player_id: str, username: str, loot_res_data):
    if isinstance(loot_res_data, dict) and loot_res_data.get("leveled_up"):
        _, stats = await sync_online_player_stats(player_id, heal_full=True)
        p = players_state.get(player_id)
        if p:
            await broadcast_to_zone(p["zone"], {
                "type": "levelup",
                "player_id": player_id,
                "username": username,
                "level": stats["level"],
                "x": p["x"],
                "y": p["y"],
            })
            if p["party_id"]:
                await send_party_update(p["party_id"])
        await broadcast_online_list()
        ws = connected_clients.get(player_id)
        if ws:
            msg_txt = f"🎊 레벨 업! Lv.{stats['level']} 달성! (공격력/최대체력 상승 & 체력 회복)"
            if stats["level"] == 5 and stats["job"] == "novice":
                msg_txt = "🌟 Lv.5 달성! 마을의 [🧙 전직 교관 레온]에게 전직할 수 있습니다!"
            await ws.send_json({"type": "system", "text": msg_txt})
        if stats["level"] % 5 == 0:
            await broadcast_all({
                "type": "chat",
                "channel": "system",
                "sender": "공지",
                "text": f"🌟 [{username}]님이 Lv.{stats['level']}을 달성했습니다!",
            })


async def broadcast_to_zone(zone_id: str, message: dict):
    dead_ids = []
    for pid, ws in list(connected_clients.items()):
        p = players_state.get(pid)
        if not p or p["zone"] != zone_id:
            continue
        try:
            await ws.send_json(message)
        except Exception:
            dead_ids.append(pid)
    for pid in dead_ids:
        await cleanup_disconnected_player(pid)


async def broadcast_all(message: dict):
    dead_ids = []
    for pid, ws in list(connected_clients.items()):
        try:
            await ws.send_json(message)
        except Exception:
            dead_ids.append(pid)
    for pid in dead_ids:
        await cleanup_disconnected_player(pid)


async def broadcast_online_list():
    await broadcast_all({"type": "online_list", "users": get_online_users_snapshot()})


def serialize_party(party_id: str) -> dict | None:
    party = parties_state.get(party_id)
    if not party:
        return None
    members = []
    for mid in party["members"]:
        mp = players_state.get(mid)
        if mp:
            members.append({
                "id": mid,
                "username": mp["username"],
                "level": mp["level"],
                "job_name": mp["job_name"],
                "zone": mp["zone"],
                "zone_name": ZONES[mp["zone"]]["name"],
                "hp": round(mp["hp"]),
                "max_hp": mp["max_hp"],
            })
    return {"id": party["id"], "leader_id": party["leader_id"], "members": members}


async def send_party_update(party_id: str):
    p_data = serialize_party(party_id)
    if not p_data:
        return
    for m in p_data["members"]:
        ws = connected_clients.get(m["id"])
        if ws:
            try:
                await ws.send_json({"type": "party_update", "party": p_data})
            except Exception:
                pass


async def remove_from_party(player_id: str):
    p = players_state.get(player_id)
    party_id = p.get("party_id") if p else None
    if not party_id:
        for pid_k, party in list(parties_state.items()):
            if player_id in party["members"]:
                party_id = pid_k
                break
    if not party_id or party_id not in parties_state:
        if p:
            p["party_id"] = None
        return

    party = parties_state[party_id]
    if player_id in party["members"]:
        party["members"].remove(player_id)
    if p:
        p["party_id"] = None

    ws = connected_clients.get(player_id)
    if ws:
        try:
            await ws.send_json({"type": "party_update", "party": None})
        except Exception:
            pass

    if not party["members"]:
        parties_state.pop(party_id, None)
    else:
        if party["leader_id"] == player_id:
            party["leader_id"] = party["members"][0]
        await send_party_update(party_id)


async def cleanup_disconnected_player(player_id: str):
    await remove_from_party(player_id)
    connected_clients.pop(player_id, None)
    players_state.pop(player_id, None)


async def verify_jwt_and_get_player(token: str) -> dict:
    if not token or not http_client or not supabase:
        raise HTTPException(401, "로그인이 필요합니다.")

    resp = await http_client.get(
        f"{SUPABASE_URL}/auth/v1/user",
        headers={"apikey": SUPABASE_KEY, "Authorization": f"Bearer {token}"},
    )
    if resp.status_code != 200:
        raise HTTPException(401, "인증 세션이 만료되었거나 유효하지 않습니다.")

    auth_user = resp.json()
    auth_id = auth_user["id"]

    res = await supabase.table("players").select("*").eq("auth_id", auth_id).execute()
    if res.data:
        return res.data[0]

    meta_name = (auth_user.get("user_metadata") or {}).get("username") or auth_user.get("email", "모험가").split("@")[0]
    created = await supabase.table("players").insert({
        "id": auth_id,
        "auth_id": auth_id,
        "username": meta_name,
    }).execute()
    return created.data[0]


async def get_current_player(authorization: str | None = Header(default=None)) -> dict:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(401, "인증 토큰이 없습니다.")
    token = authorization.split(" ", 1)[1].strip()
    return await verify_jwt_and_get_player(token)


async def update_active_quests_on_kill(player_id: str, monster_type: str):
    if not supabase:
        return
    try:
        q_res = (
            await supabase.table("player_quests")
            .select("*")
            .eq("player_id", player_id)
            .eq("status", "active")
            .execute()
        )
        updated_any = False
        for row in q_res.data:
            q_cfg = QUESTS.get(row["quest_id"])
            if q_cfg and q_cfg["target_type"] == monster_type and row["progress"] < q_cfg["target_count"]:
                new_prog = row["progress"] + 1
                await supabase.table("player_quests").update({"progress": new_prog}).eq("id", row["id"]).execute()
                updated_any = True
                if new_prog == q_cfg["target_count"]:
                    ws = connected_clients.get(player_id)
                    if ws:
                        await ws.send_json({
                            "type": "system",
                            "text": f"📜 퀘스트 [{q_cfg['title']}] 완료! 마을 장로에게 보상을 받으세요.",
                        })
        if updated_any:
            ws = connected_clients.get(player_id)
            if ws:
                await ws.send_json({"type": "quest_update"})
    except Exception as e:
        print("Quest update error:", e)


async def handle_kill_reward(player_id: str, username: str, zone_id: str, monster_type: str, exp_gain: int, mx: float, my: float):
    if not supabase:
        return

    drop_item = None
    if monster_type == "lava_dragon":
        gold = random.randint(150, 260)
        drop_item = "dragon_scale" if random.random() < 0.92 else "flame_essence"
    elif monster_type == "obsidian_knight":
        gold = random.randint(70, 120)
        r = random.random()
        if r < 0.25:
            drop_item = "dragon_scale"
        elif r < 0.75:
            drop_item = "flame_essence"
        elif r < 0.90:
            drop_item = "golem_core"
    elif monster_type == "fire_imp":
        gold = random.randint(40, 75)
        r = random.random()
        if r < 0.60:
            drop_item = "flame_essence"
        elif r < 0.85:
            drop_item = "herb"
    elif monster_type == "ancient_golem":
        gold = random.randint(65, 120)
        drop_item = "golem_core" if random.random() < 0.90 else "iron_ore"
    elif monster_type == "golem":
        gold = random.randint(25, 48)
        r = random.random()
        if r < 0.25:
            drop_item = "golem_core"
        elif r < 0.80:
            drop_item = "iron_ore"
    elif monster_type == "bat":
        gold = random.randint(18, 32)
        r = random.random()
        if r < 0.45:
            drop_item = "iron_ore"
        elif r < 0.80:
            drop_item = "herb"
    else:
        gold = random.randint(10, 22)
        r = random.random()
        if r < 0.55:
            drop_item = "slime_gel"
        elif r < 0.85:
            drop_item = "herb"

    drop_name = items_cache[drop_item]["name"] if drop_item and drop_item in items_cache else ""

    killer_state = players_state.get(player_id)
    same_zone_party_ids = []
    if killer_state and killer_state.get("party_id"):
        party = parties_state.get(killer_state["party_id"])
        if party:
            for mid in party["members"]:
                mp = players_state.get(mid)
                if mp and mp["zone"] == zone_id:
                    same_zone_party_ids.append(mid)

    extra_members = max(0, len(same_zone_party_ids) - 1)
    killer_exp = int(exp_gain * (1.0 + 0.20 * extra_members))
    killer_gold = int(gold * (1.0 + 0.10 * extra_members))

    try:
        res = await supabase.rpc(
            "grant_loot",
            {
                "p_player_id": player_id,
                "p_gold": killer_gold,
                "p_item_id": drop_item,
                "p_qty": 1 if drop_item else 0,
                "p_exp": killer_exp,
            },
        ).execute()
        await supabase.rpc("record_monster_kill", {"p_player_id": player_id, "p_monster_type": monster_type}).execute()

        ws = connected_clients.get(player_id)
        if ws:
            bonus_tag = f" (파티+{extra_members * 20}%)" if extra_members > 0 else ""
            text = f"+{killer_gold}G +{killer_exp}EXP{bonus_tag}" + (f", {drop_name}!" if drop_name else "")
            await ws.send_json({"type": "loot", "text": text, "x": mx, "y": my})

        await process_levelup_feedback(player_id, username, res.data)
        await update_active_quests_on_kill(player_id, monster_type)

        if extra_members > 0:
            share_exp = max(1, int(exp_gain * 0.50))
            share_gold = max(1, int(gold * 0.30))
            for mid in same_zone_party_ids:
                if mid == player_id:
                    continue
                mp = players_state.get(mid)
                if not mp:
                    continue
                s_res = await supabase.rpc(
                    "grant_loot",
                    {"p_player_id": mid, "p_gold": share_gold, "p_item_id": None, "p_qty": 0, "p_exp": share_exp},
                ).execute()
                mws = connected_clients.get(mid)
                if mws:
                    await mws.send_json({
                        "type": "loot",
                        "text": f"+{share_gold}G +{share_exp}EXP (파티분배)",
                        "x": mp["x"],
                        "y": mp["y"],
                    })
                await process_levelup_feedback(mid, mp["username"], s_res.data)
                await update_active_quests_on_kill(mid, monster_type)

        if monster_type in ("ancient_golem", "lava_dragon"):
            boss_title = "화염드래곤(보스)" if monster_type == "lava_dragon" else "고대 골렘(보스)"
            await broadcast_all({
                "type": "chat",
                "channel": "system",
                "sender": "공지",
                "text": f"🎉 [{username}]님이 {boss_title}를 처치했습니다!",
            })
    except Exception as e:
        print("Loot DB error:", e)


async def damage_monster(zone_id: str, m: dict, base_dmg: int, attacker: dict, now: float):
    if not m["alive"]:
        return
    is_crit = random.random() < attacker["crit_chance"]
    dmg = int(base_dmg * attacker["crit_mult"]) if is_crit else base_dmg

    m["hp"] -= dmg
    await broadcast_to_zone(zone_id, {
        "type": "hit",
        "x": m["x"],
        "y": m["y"],
        "dmg": dmg,
        "crit": is_crit,
        "target": "monster",
    })
    if m["hp"] <= 0:
        m["alive"] = False
        m["respawn_at"] = now + m["respawn_sec"]
        asyncio.create_task(
            handle_kill_reward(attacker["id"], attacker["username"], zone_id, m["type"], m["exp"], m["x"], m["y"])
        )


def spawn_projectile(zone_id: str, owner: dict, dir_x: float, dir_y: float, kind: str, speed: float, dmg_mult: float, duration: float, pierce: bool = False, aoe_radius: float = 0.0):
    projectiles_state[zone_id].append({
        "id": str(uuid.uuid4()),
        "owner_id": owner["id"],
        "kind": kind,
        "x": owner["x"] + dir_x * 16,
        "y": owner["y"] + dir_y * 16,
        "vx": dir_x * speed,
        "vy": dir_y * speed,
        "dmg": random.randint(int(owner["atk"] * dmg_mult * 0.9), int(owner["atk"] * dmg_mult * 1.1)),
        "pierce": pierce,
        "aoe_radius": aoe_radius,
        "hit_ids": set(),
        "expires_at": time.time() + duration,
    })


async def game_loop():
    dt = 1.0 / TICK_RATE
    while True:
        now = time.time()
        zone_changed = False
        changed_parties = set()

        for pid, p in list(players_state.items()):
            zone_id = p["zone"]
            z_cfg = ZONES[zone_id]
            obstacles = z_cfg["obstacles"]
            spd = p["speed"]

            nx = max(20, min(MAP_WIDTH - 20, p["x"] + p["dx"] * spd * dt))
            if not collides_obstacle(nx, p["y"], obstacles):
                p["x"] = nx
            ny = max(20, min(MAP_HEIGHT - 55, p["y"] + p["dy"] * spd * dt))
            if not collides_obstacle(p["x"], ny, obstacles):
                p["y"] = ny

            if p["attack_anim"] > 0:
                p["attack_anim"] = max(0.0, p["attack_anim"] - dt)
            if p["spin_anim"] > 0:
                p["spin_anim"] = max(0.0, p["spin_anim"] - dt)

            if now >= p["portal_cooldown"]:
                for portal in z_cfg["portals"]:
                    if math.hypot(p["x"] - portal["x"], p["y"] - portal["y"]) <= 26:
                        target_z = portal["target_zone"]
                        p["zone"] = target_z
                        p["x"] = float(portal["spawn_x"])
                        p["y"] = float(portal["spawn_y"])
                        p["portal_cooldown"] = now + 1.5
                        zone_changed = True
                        if p["party_id"]:
                            changed_parties.add(p["party_id"])
                        ws = connected_clients.get(pid)
                        if ws:
                            await ws.send_json({"type": "zone_info", "zone": get_zone_info(target_z), "portal": True})
                        break

        for zone_id, z_cfg in ZONES.items():
            safe_x = z_cfg["safe_x"]
            obstacles = z_cfg["obstacles"]
            zone_players = {pid: p for pid, p in players_state.items() if p["zone"] == zone_id}
            zone_monsters = monsters_state[zone_id]

            # 투사체 이동 및 충돌
            alive_projectiles = []
            for proj in projectiles_state[zone_id]:
                if now >= proj["expires_at"]:
                    continue
                proj["x"] += proj["vx"] * dt
                proj["y"] += proj["vy"] * dt
                if not (0 <= proj["x"] <= MAP_WIDTH and 0 <= proj["y"] <= MAP_HEIGHT):
                    continue
                if collides_obstacle(proj["x"], proj["y"], obstacles, radius=4):
                    continue

                owner = players_state.get(proj["owner_id"])
                if not owner:
                    continue

                consumed = False
                for mid, m in zone_monsters.items():
                    if not m["alive"] or mid in proj["hit_ids"]:
                        continue
                    if math.hypot(m["x"] - proj["x"], m["y"] - proj["y"]) <= 28:
                        proj["hit_ids"].add(mid)
                        if proj["aoe_radius"] > 0:
                            # 파이어볼 광역 폭발!
                            await broadcast_to_zone(zone_id, {
                                "type": "skill_fx", "skill": "fireball_boom", "x": proj["x"], "y": proj["y"], "r": proj["aoe_radius"]
                            })
                            for am in zone_monsters.values():
                                if am["alive"] and math.hypot(am["x"] - proj["x"], am["y"] - proj["y"]) <= proj["aoe_radius"]:
                                    await damage_monster(zone_id, am, proj["dmg"], owner, now)
                            consumed = True
                            break
                        else:
                            await damage_monster(zone_id, m, proj["dmg"], owner, now)
                            if not proj["pierce"]:
                                consumed = True
                                break
                if not consumed:
                    alive_projectiles.append(proj)
            projectiles_state[zone_id] = alive_projectiles

            # 몬스터 AI
            for mid, m in zone_monsters.items():
                if not m["alive"]:
                    if now >= m["respawn_at"]:
                        zone_monsters[mid] = spawn_monster(zone_id, mid, m["type"], m["min_x"], m["max_x"])
                    continue

                nearest_p = None
                nearest_dist = 185.0
                for pid, p in zone_players.items():
                    if safe_x > 0 and p["x"] < safe_x:
                        continue
                    d = math.hypot(p["x"] - m["x"], p["y"] - m["y"])
                    if d < nearest_dist:
                        nearest_dist = d
                        nearest_p = (pid, p)

                if nearest_p:
                    pid, target = nearest_p
                    if nearest_dist > 30:
                        m["vx"] = ((target["x"] - m["x"]) / nearest_dist) * m["speed"]
                        m["vy"] = ((target["y"] - m["y"]) / nearest_dist) * m["speed"]
                    else:
                        m["vx"] = 0.0
                        m["vy"] = 0.0
                        if now >= m["next_attack"]:
                            m["next_attack"] = now + 1.15
                            raw_atk = m["atk"]
                            taken = max(1, int(raw_atk * (1.0 - target["dmg_reduce"])))
                            target["hp"] -= taken
                            await broadcast_to_zone(zone_id, {
                                "type": "hit",
                                "x": target["x"],
                                "y": target["y"],
                                "dmg": taken,
                                "crit": False,
                                "target": "player",
                            })
                            if target["hp"] <= 0:
                                target["hp"] = target["max_hp"]
                                target["zone"] = "town"
                                target["x"] = 75.0
                                target["y"] = 250.0
                                target["portal_cooldown"] = now + 1.5
                                zone_changed = True
                                if target["party_id"]:
                                    changed_parties.add(target["party_id"])
                                ws = connected_clients.get(pid)
                                if ws:
                                    await ws.send_json({"type": "zone_info", "zone": get_zone_info("town"), "portal": True})
                                    await ws.send_json({
                                        "type": "system",
                                        "text": "체력이 0이 되어 마을(안전지대)에서 부활했습니다!",
                                    })
                else:
                    if now >= m["next_move_change"]:
                        m["vx"] = random.choice([-35, 0, 35])
                        m["vy"] = random.choice([-35, 0, 35])
                        m["next_move_change"] = now + random.uniform(1.2, 2.8)

                if m["vx"] < 0:
                    m["facing"] = "left"
                elif m["vx"] > 0:
                    m["facing"] = "right"

                mx_new = m["x"] + m["vx"] * dt
                my_new = m["y"] + m["vy"] * dt
                min_bound_x = (safe_x + 25) if safe_x > 0 else 30

                if mx_new < min_bound_x or mx_new > MAP_WIDTH - 30:
                    m["vx"] *= -1
                    mx_new = max(min_bound_x, min(MAP_WIDTH - 30, mx_new))
                if my_new < 30 or my_new > MAP_HEIGHT - 60:
                    m["vy"] *= -1
                    my_new = max(30, min(MAP_HEIGHT - 60, my_new))

                if m["flying"] or not collides_obstacle(mx_new, m["y"], obstacles, radius=14):
                    m["x"] = mx_new
                else:
                    m["vx"] *= -1
                if m["flying"] or not collides_obstacle(m["x"], my_new, obstacles, radius=14):
                    m["y"] = my_new
                else:
                    m["vy"] *= -1

            if zone_players:
                boss_status = None
                boss_key = "ancient_0" if zone_id == "ruins" else "dragon_0" if zone_id == "abyss" else None
                if boss_key and boss_key in zone_monsters:
                    boss = zone_monsters[boss_key]
                    boss_status = {
                        "name": "화염드래곤" if zone_id == "abyss" else "고대 골렘",
                        "alive": boss["alive"],
                        "respawn_in": max(0.0, round(boss["respawn_at"] - now, 1)) if not boss["alive"] else 0.0,
                    }

                await broadcast_to_zone(zone_id, {
                    "type": "state",
                    "players": list(zone_players.values()),
                    "monsters": [m for m in zone_monsters.values() if m["alive"]],
                    "projectiles": [
                        {"x": pr["x"], "y": pr["y"], "vx": pr["vx"], "vy": pr["vy"], "kind": pr["kind"]}
                        for pr in projectiles_state[zone_id]
                    ],
                    "boss_status": boss_status,
                })

        if zone_changed:
            await broadcast_online_list()
        for ptid in changed_parties:
            await send_party_update(ptid)

        await asyncio.sleep(dt)


@asynccontextmanager
async def lifespan(app: FastAPI):
    global supabase, http_client
    if not SUPABASE_URL or not SUPABASE_KEY:
        raise RuntimeError(".env 파일에 SUPABASE_URL과 SUPABASE_KEY를 설정해주세요.")
    supabase = await acreate_client(SUPABASE_URL, SUPABASE_KEY)
    http_client = httpx.AsyncClient(timeout=10.0)

    res = await supabase.table("items").select("*").execute()
    for item in res.data:
        items_cache[item["id"]] = item

    init_monsters()
    loop_task = asyncio.create_task(game_loop())
    yield
    loop_task.cancel()
    await http_client.aclose()


app = FastAPI(lifespan=lifespan)
app.mount("/static", StaticFiles(directory="static"), name="static")


@app.get("/")
async def root():
    return FileResponse("static/index.html")


@app.get("/health")
async def health():
    return {"status": "ok", "online": len(players_state)}


class SignupReq(BaseModel):
    email: str
    password: str
    username: str

class LoginReq(BaseModel):
    email: str
    password: str

class CraftReq(BaseModel):
    recipe_id: str

class EquipReq(BaseModel):
    item_id: str

class UnequipReq(BaseModel):
    slot: str

class UseItemReq(BaseModel):
    item_id: str

class MarketListReq(BaseModel):
    item_id: str
    quantity: int
    total_price: int

class MarketActionReq(BaseModel):
    listing_id: str

class ShopBuyReq(BaseModel):
    item_id: str
    quantity: int = 1

class ShopSellReq(BaseModel):
    item_id: str
    quantity: int = 1

class EnhanceReq(BaseModel):
    slot: str

class QuestActionReq(BaseModel):
    quest_id: str

class GuildCreateReq(BaseModel):
    name: str

class GuildJoinReq(BaseModel):
    guild_id: str

class GuildNoticeReq(BaseModel):
    notice: str

class JobChangeReq(BaseModel):
    job: str


@app.post("/api/auth/signup")
async def signup(req: SignupReq):
    email = req.email.strip().lower()
    password = req.password
    username = req.username.strip()

    if "@" not in email:
        raise HTTPException(400, "올바른 이메일 주소를 입력해주세요.")
    if len(password) < 6:
        raise HTTPException(400, "비밀번호는 6자 이상이어야 합니다.")
    if not (2 <= len(username) <= 12):
        raise HTTPException(400, "닉네임은 2~12자여야 합니다.")

    dup = await supabase.table("players").select("id").eq("username", username).execute()
    if dup.data:
        raise HTTPException(400, "이미 사용 중인 닉네임입니다.")

    try:
        auth_res = await supabase.auth.admin.create_user({
            "email": email,
            "password": password,
            "email_confirm": True,
            "user_metadata": {"username": username},
        })
        auth_user = auth_res.user
    except Exception as e:
        raise HTTPException(400, f"회원가입 실패 (이미 가입된 이메일일 수 있습니다): {e}")

    player_row = await supabase.table("players").insert({
        "id": auth_user.id,
        "auth_id": auth_user.id,
        "username": username,
    }).execute()

    token_resp = await http_client.post(
        f"{SUPABASE_URL}/auth/v1/token?grant_type=password",
        headers={"apikey": SUPABASE_KEY, "Content-Type": "application/json"},
        json={"email": email, "password": password},
    )
    if token_resp.status_code != 200:
        raise HTTPException(400, "계정은 생성되었으나 로그인에 실패했습니다.")

    return {"access_token": token_resp.json()["access_token"], "player": player_row.data[0]}


@app.post("/api/auth/login")
async def login(req: LoginReq):
    email = req.email.strip().lower()
    resp = await http_client.post(
        f"{SUPABASE_URL}/auth/v1/token?grant_type=password",
        headers={"apikey": SUPABASE_KEY, "Content-Type": "application/json"},
        json={"email": email, "password": req.password},
    )
    if resp.status_code != 200:
        raise HTTPException(401, "이메일 또는 비밀번호가 올바르지 않습니다.")

    data = resp.json()
    player = await verify_jwt_and_get_player(data["access_token"])
    return {"access_token": data["access_token"], "player": player}


@app.get("/api/player/me")
async def get_my_data(player: dict = Depends(get_current_player)):
    player_id = player["id"]
    inv_res = (
        await supabase.table("inventory")
        .select("item_id, quantity, items(*)")
        .eq("player_id", player_id)
        .gt("quantity", 0)
        .execute()
    )
    q_res = (
        await supabase.table("player_quests")
        .select("*")
        .eq("player_id", player_id)
        .execute()
    )
    q_map = {row["quest_id"]: row for row in q_res.data}
    quests_merged = []
    for qid, qcfg in QUESTS.items():
        pq = q_map.get(qid, {"status": "idle", "progress": 0, "completed_count": 0})
        quests_merged.append({
            **qcfg,
            "status": pq["status"],
            "progress": pq["progress"],
            "completed_count": pq["completed_count"],
        })

    my_guild = None
    if player.get("guild_id"):
        g_res = await supabase.table("guilds").select("*").eq("id", player["guild_id"]).execute()
        if g_res.data:
            g_row = g_res.data[0]
            mem_res = (
                await supabase.table("players")
                .select("id, username, level, guild_role")
                .eq("guild_id", g_row["id"])
                .order("level", desc=True)
                .execute()
            )
            my_guild = {**g_row, "members": mem_res.data}

    b_res = await supabase.table("player_bestiary").select("monster_type, kills").eq("player_id", player_id).execute()
    kills_map = {row["monster_type"]: row["kills"] for row in b_res.data}
    bestiary = []
    for mtype, tpl in MONSTER_TEMPLATES.items():
        k = kills_map.get(mtype, 0)
        bestiary.append({
            "type": mtype,
            "name": tpl["name"],
            "zone_label": tpl["zone_label"],
            "kills": k,
            "unlocked": k > 0,
            "hp": tpl["hp"] if k > 0 else "???",
            "atk": tpl["atk"] if k > 0 else "???",
            "exp": tpl["exp"] if k > 0 else "???",
            "drops_label": tpl["drops_label"] if k > 0 else "1회 처치 시 해금",
        })

    stats = compute_stats(player)
    online_p = players_state.get(player_id)
    current_hp = online_p["hp"] if online_p else stats["max_hp"]
    return {
        "player": player,
        "stats": stats,
        "current_hp": current_hp,
        "inventory": inv_res.data,
        "quests": quests_merged,
        "guild": my_guild,
        "bestiary": bestiary,
    }


@app.post("/api/job/change")
async def change_job(req: JobChangeReq, player: dict = Depends(get_current_player)):
    ensure_in_town(player["id"])
    try:
        await supabase.rpc(
            "advance_job",
            {"p_player_id": player["id"], "p_new_job": req.job, "p_reclass_cost": 300},
        ).execute()
        _, stats = await sync_online_player_stats(player["id"], heal_full=True)
        await broadcast_online_list()
        p = players_state.get(player["id"])
        if p and p["party_id"]:
            await send_party_update(p["party_id"])
        if p:
            await broadcast_to_zone(p["zone"], {
                "type": "levelup",
                "player_id": player["id"],
                "username": player["username"],
                "level": stats["level"],
                "x": p["x"],
                "y": p["y"],
            })
        await broadcast_all({
            "type": "chat",
            "channel": "system",
            "sender": "공지",
            "text": f"⚔️ [{player['username']}]님이 [{stats['job_name']}]로 전직했습니다!",
        })
        return {"ok": True, "job": stats["job"], "job_name": stats["job_name"]}
    except Exception as e:
        raise HTTPException(400, str(e))


@app.post("/api/craft")
async def craft_item(req: CraftReq, player: dict = Depends(get_current_player)):
    try:
        res = await supabase.rpc(
            "craft_item", {"p_player_id": player["id"], "p_recipe_id": req.recipe_id}
        ).execute()
        return {"ok": True, "crafted": res.data}
    except Exception as e:
        raise HTTPException(400, str(e))


@app.post("/api/equip")
async def equip_item(req: EquipReq, player: dict = Depends(get_current_player)):
    try:
        await supabase.rpc(
            "equip_item", {"p_player_id": player["id"], "p_item_id": req.item_id}
        ).execute()
        await sync_online_player_stats(player["id"])
        return {"ok": True}
    except Exception as e:
        raise HTTPException(400, str(e))


@app.post("/api/unequip")
async def unequip_item(req: UnequipReq, player: dict = Depends(get_current_player)):
    try:
        await supabase.rpc(
            "unequip_item", {"p_player_id": player["id"], "p_slot": req.slot}
        ).execute()
        await sync_online_player_stats(player["id"])
        return {"ok": True}
    except Exception as e:
        raise HTTPException(400, str(e))


@app.post("/api/use")
async def use_item(req: UseItemReq, player: dict = Depends(get_current_player)):
    try:
        res = await supabase.rpc(
            "use_consumable", {"p_player_id": player["id"], "p_item_id": req.item_id}
        ).execute()
        heal = int(res.data or 0)
        p = players_state.get(player["id"])
        if p and heal > 0:
            p["hp"] = min(p["max_hp"], p["hp"] + heal)
            await broadcast_to_zone(p["zone"], {"type": "heal", "x": p["x"], "y": p["y"], "amount": heal})
        return {"ok": True, "heal": heal}
    except Exception as e:
        raise HTTPException(400, str(e))


def ensure_in_town(player_id: str):
    p = players_state.get(player_id)
    if p and p["zone"] != "town":
        raise HTTPException(400, "마을(안전지대)로 이동한 뒤 이용할 수 있습니다.")


@app.post("/api/shop/buy")
async def shop_buy(req: ShopBuyReq, player: dict = Depends(get_current_player)):
    ensure_in_town(player["id"])
    cfg = SHOP_ITEMS.get(req.item_id)
    if not cfg:
        raise HTTPException(400, "상점에서 판매하지 않는 물품입니다.")
    try:
        await supabase.rpc(
            "npc_buy_item",
            {"p_player_id": player["id"], "p_item_id": req.item_id, "p_qty": req.quantity, "p_unit_price": cfg["price"]},
        ).execute()
        return {"ok": True}
    except Exception as e:
        raise HTTPException(400, str(e))


@app.post("/api/shop/sell")
async def shop_sell(req: ShopSellReq, player: dict = Depends(get_current_player)):
    ensure_in_town(player["id"])
    try:
        res = await supabase.rpc(
            "npc_sell_item",
            {"p_player_id": player["id"], "p_item_id": req.item_id, "p_qty": req.quantity},
        ).execute()
        return {"ok": True, "earned": res.data}
    except Exception as e:
        raise HTTPException(400, str(e))


@app.post("/api/enhance")
async def enhance_gear(req: EnhanceReq, player: dict = Depends(get_current_player)):
    ensure_in_town(player["id"])
    if req.slot not in ("weapon", "armor"):
        raise HTTPException(400, "잘못된 슬롯입니다.")

    cur_plus = int(player.get("weapon_plus" if req.slot == "weapon" else "armor_plus", 0))
    cost = ENHANCE_TABLE.get(cur_plus)
    if not cost:
        raise HTTPException(400, "이미 최대 강화(+7)입니다.")

    try:
        res = await supabase.rpc(
            "enhance_slot",
            {
                "p_player_id": player["id"],
                "p_slot": req.slot,
                "p_gold_cost": cost["gold"],
                "p_ore_cost": cost["ore"],
                "p_core_cost": cost["core"],
                "p_success_rate": cost["rate"],
            },
        ).execute()
        await sync_online_player_stats(player["id"])
        return res.data
    except Exception as e:
        raise HTTPException(400, str(e))


@app.post("/api/quest/accept")
async def accept_quest(req: QuestActionReq, player: dict = Depends(get_current_player)):
    ensure_in_town(player["id"])
    if req.quest_id not in QUESTS:
        raise HTTPException(400, "존재하지 않는 퀘스트입니다.")

    existing = (
        await supabase.table("player_quests")
        .select("*")
        .eq("player_id", player["id"])
        .eq("quest_id", req.quest_id)
        .execute()
    )
    if existing.data and existing.data[0]["status"] == "active":
        raise HTTPException(400, "이미 진행 중인 퀘스트입니다.")

    await supabase.table("player_quests").upsert(
        {"player_id": player["id"], "quest_id": req.quest_id, "status": "active", "progress": 0},
        on_conflict="player_id,quest_id",
    ).execute()
    return {"ok": True}


@app.post("/api/quest/claim")
async def claim_quest(req: QuestActionReq, player: dict = Depends(get_current_player)):
    ensure_in_town(player["id"])
    q = QUESTS.get(req.quest_id)
    if not q:
        raise HTTPException(400, "존재하지 않는 퀘스트입니다.")
    try:
        res = await supabase.rpc(
            "claim_quest_reward",
            {
                "p_player_id": player["id"],
                "p_quest_id": req.quest_id,
                "p_target": q["target_count"],
                "p_gold": q["gold"],
                "p_exp": q["exp"],
                "p_item_id": q["item_id"],
                "p_item_qty": q["item_qty"],
            },
        ).execute()
        await process_levelup_feedback(player["id"], player["username"], res.data)
        return {"ok": True}
    except Exception as e:
        raise HTTPException(400, str(e))


@app.get("/api/guilds")
async def list_guilds():
    g_res = await supabase.table("guilds").select("id, name, notice, leader_id, created_at").order("created_at", desc=True).execute()
    p_res = await supabase.table("players").select("guild_id").not_.is_("guild_id", "null").execute()
    counts = {}
    for row in p_res.data:
        gid = row["guild_id"]
        counts[gid] = counts.get(gid, 0) + 1
    return [{**g, "member_count": counts.get(g["id"], 0)} for g in g_res.data]


@app.post("/api/guild/create")
async def create_guild(req: GuildCreateReq, player: dict = Depends(get_current_player)):
    name = req.name.strip()
    if not (2 <= len(name) <= 12):
        raise HTTPException(400, "길드 이름은 2~12자여야 합니다.")
    try:
        await supabase.rpc("create_guild", {"p_player_id": player["id"], "p_name": name, "p_cost": 300}).execute()
        await sync_online_player_stats(player["id"])
        await broadcast_online_list()
        return {"ok": True}
    except Exception as e:
        raise HTTPException(400, str(e))


@app.post("/api/guild/join")
async def join_guild(req: GuildJoinReq, player: dict = Depends(get_current_player)):
    try:
        await supabase.rpc("join_guild", {"p_player_id": player["id"], "p_guild_id": req.guild_id}).execute()
        await sync_online_player_stats(player["id"])
        await broadcast_online_list()
        return {"ok": True}
    except Exception as e:
        raise HTTPException(400, str(e))


@app.post("/api/guild/leave")
async def leave_guild(player: dict = Depends(get_current_player)):
    try:
        await supabase.rpc("leave_guild", {"p_player_id": player["id"]}).execute()
        await sync_online_player_stats(player["id"])
        await broadcast_online_list()
        return {"ok": True}
    except Exception as e:
        raise HTTPException(400, str(e))


@app.post("/api/guild/notice")
async def update_guild_notice(req: GuildNoticeReq, player: dict = Depends(get_current_player)):
    if not player.get("guild_id") or player.get("guild_role") != "leader":
        raise HTTPException(403, "길드장만 공지를 수정할 수 있습니다.")
    notice = req.notice.strip()[:80]
    if not notice:
        raise HTTPException(400, "공지 내용을 입력해주세요.")
    await supabase.table("guilds").update({"notice": notice}).eq("id", player["guild_id"]).execute()
    return {"ok": True}


@app.post("/api/market/list")
async def list_market_item(req: MarketListReq, player: dict = Depends(get_current_player)):
    try:
        res = await supabase.rpc(
            "list_item_on_market",
            {
                "p_seller_id": player["id"],
                "p_item_id": req.item_id,
                "p_qty": req.quantity,
                "p_total_price": req.total_price,
            },
        ).execute()
        return {"ok": True, "listing_id": res.data}
    except Exception as e:
        raise HTTPException(400, str(e))


@app.post("/api/market/buy")
async def buy_market_item(req: MarketActionReq, player: dict = Depends(get_current_player)):
    try:
        await supabase.rpc(
            "buy_market_item",
            {"p_buyer_id": player["id"], "p_listing_id": req.listing_id},
        ).execute()

        l_res = (
            await supabase.table("market_listings")
            .select("seller_id, quantity, total_price, items(name)")
            .eq("id", req.listing_id)
            .single()
            .execute()
        )
        listing = l_res.data
        seller_ws = connected_clients.get(listing["seller_id"])
        if seller_ws:
            await supabase.table("market_listings").update({"seller_notified": True}).eq("id", req.listing_id).execute()
            await seller_ws.send_json({
                "type": "market_sold",
                "text": f"💰 거래소에 올린 [{listing['items']['name']} x{listing['quantity']}]이(가) {listing['total_price']}G에 판매되었습니다!",
            })
        return {"ok": True}
    except Exception as e:
        raise HTTPException(400, str(e))


@app.post("/api/market/cancel")
async def cancel_market_item(req: MarketActionReq, player: dict = Depends(get_current_player)):
    try:
        await supabase.rpc(
            "cancel_market_listing",
            {"p_seller_id": player["id"], "p_listing_id": req.listing_id},
        ).execute()
        return {"ok": True}
    except Exception as e:
        raise HTTPException(400, str(e))


@app.get("/api/recipes")
async def get_recipes():
    res = await supabase.table("crafting_recipes").select("*").execute()
    enriched = []
    for r in res.data:
        result_item = items_cache.get(r["result_item_id"], {"name": r["result_item_id"], "description": ""})
        ings = []
        for ing in r["ingredients"]:
            ing_item = items_cache.get(ing["item_id"], {"name": ing["item_id"]})
            ings.append({"item_id": ing["item_id"], "name": ing_item["name"], "qty": ing["qty"]})
        enriched.append({
            "id": r["id"],
            "result_item": result_item,
            "result_qty": r["result_qty"],
            "ingredients": ings,
        })
    return enriched


@app.get("/api/market")
async def get_market(q: str = "", item_type: str = ""):
    res = (
        await supabase.table("market_listings")
        .select("id, seller_id, item_id, quantity, total_price, items(name, description, type), players!market_listings_seller_id_fkey(username)")
        .eq("status", "active")
        .order("created_at", desc=True)
        .execute()
    )
    data = res.data
    keyword = q.strip().lower()
    if keyword:
        data = [row for row in data if keyword in row["items"]["name"].lower()]
    if item_type:
        data = [row for row in data if row["items"]["type"] == item_type]
    return data


@app.get("/api/ranking")
async def get_ranking():
    res = (
        await supabase.table("players")
        .select("username, level, exp, gold, job")
        .order("level", desc=True)
        .order("exp", desc=True)
        .order("gold", desc=True)
        .limit(10)
        .execute()
    )
    return [{**row, "job_name": JOB_CONFIGS.get(row.get("job") or "novice", JOB_CONFIGS["novice"])["name"]} for row in res.data]


@app.get("/api/online")
async def get_online():
    return get_online_users_snapshot()


async def check_offline_sales(player_id: str, websocket: WebSocket):
    res = (
        await supabase.table("market_listings")
        .select("id, quantity, total_price")
        .eq("seller_id", player_id)
        .eq("status", "sold")
        .eq("seller_notified", False)
        .execute()
    )
    if res.data:
        total_g = sum(r["total_price"] for r in res.data)
        ids = [r["id"] for r in res.data]
        await supabase.table("market_listings").update({"seller_notified": True}).in_("id", ids).execute()
        await websocket.send_json({
            "type": "market_sold",
            "text": f"💰 부재 중 거래소에서 {len(res.data)}건(총 {total_g:,}G)이 판매 정산되었습니다!",
        })


@app.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket):
    await websocket.accept()
    token = websocket.query_params.get("token", "")
    try:
        player_row = await verify_jwt_and_get_player(token)
    except HTTPException:
        await websocket.close(code=1008)
        return

    player_id = player_row["id"]
    username = player_row["username"]

    old_ws = connected_clients.get(player_id)
    if old_ws:
        try:
            await old_ws.close(code=4000)
        except Exception:
            pass

    stats = compute_stats(player_row)
    g_name = await get_guild_name_for_player(player_row)
    connected_clients[player_id] = websocket
    players_state[player_id] = {
        "id": player_id,
        "username": username,
        "level": stats["level"],
        "exp": stats["exp"],
        "next_exp": stats["next_exp"],
        "job": stats["job"],
        "job_name": stats["job_name"],
        "guild_id": player_row.get("guild_id"),
        "guild_name": g_name,
        "party_id": None,
        "zone": "town",
        "x": 75.0,
        "y": 250.0,
        "dx": 0.0,
        "dy": 0.0,
        "aim_x": 1.0,
        "aim_y": 0.0,
        "facing": "right",
        "hp": stats["max_hp"],
        "max_hp": stats["max_hp"],
        "atk": stats["atk"],
        "speed": stats["speed"],
        "crit_chance": stats["crit_chance"],
        "crit_mult": stats["crit_mult"],
        "dmg_reduce": stats["dmg_reduce"],
        "atk_cd": stats["atk_cd"],
        "equipped_weapon": stats["equipped_weapon"],
        "equipped_armor": stats["equipped_armor"],
        "weapon_plus": stats["weapon_plus"],
        "armor_plus": stats["armor_plus"],
        "last_attack": 0.0,
        "cd_q_until": 0.0,
        "cd_e_until": 0.0,
        "last_chat": 0.0,
        "attack_anim": 0.0,
        "spin_anim": 0.0,
        "portal_cooldown": 0.0,
    }

    await websocket.send_json({"type": "zone_info", "zone": get_zone_info("town"), "portal": False})
    await check_offline_sales(player_id, websocket)
    await broadcast_online_list()
    await broadcast_all({
        "type": "chat",
        "channel": "system",
        "sender": "시스템",
        "text": f"✨ [Lv.{stats['level']} {stats['job_name']} {username}]님이 게임에 접속했습니다.",
    })

    try:
        while True:
            data = await websocket.receive_json()
            p = players_state.get(player_id)
            if not p:
                continue

            msg_type = data.get("type")

            if msg_type == "move":
                dx = float(data.get("dx", 0))
                dy = float(data.get("dy", 0))
                if dx < 0:
                    p["facing"] = "left"
                elif dx > 0:
                    p["facing"] = "right"

                mag = math.hypot(dx, dy)
                if mag > 0:
                    p["dx"] = dx / mag
                    p["dy"] = dy / mag
                    p["aim_x"] = p["dx"]
                    p["aim_y"] = p["dy"]
                else:
                    p["dx"] = 0.0
                    p["dy"] = 0.0

            elif msg_type == "attack":
                now = time.time()
                if now - p["last_attack"] < p["atk_cd"]:
                    continue
                p["last_attack"] = now
                p["attack_anim"] = 0.22
                zone_id = p["zone"]
                job = p["job"]

                if job == "mage":
                    spawn_projectile(zone_id, p, p["aim_x"], p["aim_y"], "magic_bolt", 480.0, 0.95, 0.85)
                elif job == "archer":
                    spawn_projectile(zone_id, p, p["aim_x"], p["aim_y"], "arrow", 560.0, 0.90, 0.80)
                else:
                    rng = 94 if job == "warrior" else 78
                    mult = 1.15 if job == "warrior" else 1.0
                    for m in monsters_state[zone_id].values():
                        if not m["alive"]:
                            continue
                        if math.hypot(m["x"] - p["x"], m["y"] - p["y"]) <= rng:
                            dmg = random.randint(int(p["atk"] * mult * 0.85), int(p["atk"] * mult * 1.15))
                            await damage_monster(zone_id, m, dmg, p, now)

            elif msg_type == "skill":
                skill = data.get("skill")
                now = time.time()
                zone_id = p["zone"]
                job = p["job"]

                # --- Q 스킬 (직업별 분기) ---
                if skill == "q" and now >= p["cd_q_until"]:
                    if job == "warrior":
                        p["cd_q_until"] = now + 4.0
                        p["spin_anim"] = 0.35
                        await websocket.send_json({"type": "skill_cd", "skill": "q", "cd": 4.0})
                        await broadcast_to_zone(zone_id, {"type": "skill_fx", "skill": "q_warrior", "x": p["x"], "y": p["y"]})
                        for m in monsters_state[zone_id].values():
                            if m["alive"] and math.hypot(m["x"] - p["x"], m["y"] - p["y"]) <= 140:
                                dmg = random.randint(int(p["atk"] * 1.9), int(p["atk"] * 2.25))
                                await damage_monster(zone_id, m, dmg, p, now)

                    elif job == "mage":
                        p["cd_q_until"] = now + 3.5
                        p["attack_anim"] = 0.22
                        await websocket.send_json({"type": "skill_cd", "skill": "q", "cd": 3.5})
                        await broadcast_to_zone(zone_id, {"type": "skill_fx", "skill": "e", "x": p["x"], "y": p["y"]})
                        spawn_projectile(zone_id, p, p["aim_x"], p["aim_y"], "fireball", 410.0, 1.85, 0.90, aoe_radius=95.0)

                    elif job == "archer":
                        p["cd_q_until"] = now + 3.5
                        p["attack_anim"] = 0.20
                        await websocket.send_json({"type": "skill_cd", "skill": "q", "cd": 3.5})
                        await broadcast_to_zone(zone_id, {"type": "skill_fx", "skill": "e", "x": p["x"], "y": p["y"]})
                        base_ang = math.atan2(p["aim_y"], p["aim_x"])
                        for offset in (-0.26, 0.0, 0.26):
                            ang = base_ang + offset
                            spawn_projectile(zone_id, p, math.cos(ang), math.sin(ang), "arrow", 560.0, 1.15, 0.80)

                    else:  # novice
                        p["cd_q_until"] = now + 4.0
                        p["spin_anim"] = 0.35
                        await websocket.send_json({"type": "skill_cd", "skill": "q", "cd": 4.0})
                        await broadcast_to_zone(zone_id, {"type": "skill_fx", "skill": "q", "x": p["x"], "y": p["y"]})
                        for m in monsters_state[zone_id].values():
                            if m["alive"] and math.hypot(m["x"] - p["x"], m["y"] - p["y"]) <= 115:
                                dmg = random.randint(int(p["atk"] * 1.6), int(p["atk"] * 1.95))
                                await damage_monster(zone_id, m, dmg, p, now)

                # --- E 스킬 (직업별 분기) ---
                elif skill == "e" and now >= p["cd_e_until"]:
                    if job == "warrior":
                        p["cd_e_until"] = now + 3.5
                        p["attack_anim"] = 0.25
                        await websocket.send_json({"type": "skill_cd", "skill": "e", "cd": 3.5})
                        old_x, old_y = p["x"], p["y"]
                        nx, ny = move_with_dash(old_x, old_y, p["aim_x"], p["aim_y"], 125.0, ZONES[zone_id]["obstacles"])
                        p["x"], p["y"] = nx, ny
                        await broadcast_to_zone(zone_id, {"type": "skill_fx", "skill": "dash", "x": nx, "y": ny})
                        for m in monsters_state[zone_id].values():
                            if m["alive"] and math.hypot(m["x"] - nx, m["y"] - ny) <= 95:
                                dmg = random.randint(int(p["atk"] * 1.55), int(p["atk"] * 1.85))
                                await damage_monster(zone_id, m, dmg, p, now)

                    elif job == "mage":
                        p["cd_e_until"] = now + 6.0
                        p["attack_anim"] = 0.28
                        await websocket.send_json({"type": "skill_cd", "skill": "e", "cd": 6.0})
                        tx = max(30.0, min(float(MAP_WIDTH - 30), p["x"] + p["aim_x"] * 125.0))
                        ty = max(30.0, min(float(MAP_HEIGHT - 60), p["y"] + p["aim_y"] * 125.0))
                        await broadcast_to_zone(zone_id, {"type": "skill_fx", "skill": "meteor", "x": tx, "y": ty})
                        for m in monsters_state[zone_id].values():
                            if m["alive"] and math.hypot(m["x"] - tx, m["y"] - ty) <= 135:
                                dmg = random.randint(int(p["atk"] * 2.55), int(p["atk"] * 3.0))
                                await damage_monster(zone_id, m, dmg, p, now)

                    elif job == "archer":
                        p["cd_e_until"] = now + 4.0
                        p["attack_anim"] = 0.22
                        await websocket.send_json({"type": "skill_cd", "skill": "e", "cd": 4.0})
                        await broadcast_to_zone(zone_id, {"type": "skill_fx", "skill": "e", "x": p["x"], "y": p["y"]})
                        spawn_projectile(zone_id, p, p["aim_x"], p["aim_y"], "pierce_arrow", 660.0, 2.0, 0.90, pierce=True)
                        # 백스텝 회피 이동
                        bx, by = move_with_dash(p["x"], p["y"], -p["aim_x"], -p["aim_y"], 55.0, ZONES[zone_id]["obstacles"])
                        p["x"], p["y"] = bx, by

                    else:  # novice
                        p["cd_e_until"] = now + 3.0
                        p["attack_anim"] = 0.22
                        await websocket.send_json({"type": "skill_cd", "skill": "e", "cd": 3.0})
                        await broadcast_to_zone(zone_id, {"type": "skill_fx", "skill": "e", "x": p["x"], "y": p["y"]})
                        spawn_projectile(zone_id, p, p["aim_x"], p["aim_y"], "sword", 430.0, 1.5, 0.85)

            elif msg_type == "party":
                action = data.get("action")
                if action == "create":
                    if p["party_id"]:
                        continue
                    ptid = str(uuid.uuid4())[:8]
                    parties_state[ptid] = {"id": ptid, "leader_id": player_id, "members": [player_id]}
                    p["party_id"] = ptid
                    await send_party_update(ptid)
                    await broadcast_online_list()

                elif action == "invite":
                    target_name = str(data.get("target_username", "")).strip()
                    if not p["party_id"]:
                        ptid = str(uuid.uuid4())[:8]
                        parties_state[ptid] = {"id": ptid, "leader_id": player_id, "members": [player_id]}
                        p["party_id"] = ptid
                        await send_party_update(ptid)

                    party = parties_state.get(p["party_id"])
                    if not party or len(party["members"]) >= 4:
                        await websocket.send_json({"type": "system", "text": "파티 정원(4명)이 가득 찼습니다."})
                        continue

                    t_pid = None
                    for cand_id, cand in players_state.items():
                        if cand["username"].lower() == target_name.lower():
                            t_pid = cand_id
                            break
                    if not t_pid:
                        await websocket.send_json({"type": "system", "text": f"'{target_name}'님이 접속 중이 아닙니다."})
                        continue
                    if players_state[t_pid].get("party_id"):
                        await websocket.send_json({"type": "system", "text": f"'{target_name}'님은 이미 다른 파티에 있습니다."})
                        continue

                    tws = connected_clients.get(t_pid)
                    if tws:
                        await tws.send_json({
                            "type": "party_invite",
                            "party_id": p["party_id"],
                            "from_username": username,
                        })
                        await websocket.send_json({"type": "system", "text": f"🤝 [{target_name}]님에게 파티 초대를 보냈습니다."})

                elif action == "accept":
                    ptid = data.get("party_id")
                    party = parties_state.get(ptid)
                    if not party:
                        await websocket.send_json({"type": "system", "text": "만료되었거나 해체된 파티입니다."})
                        continue
                    if p["party_id"]:
                        await websocket.send_json({"type": "system", "text": "이미 다른 파티에 소속되어 있습니다."})
                        continue
                    if len(party["members"]) >= 4:
                        await websocket.send_json({"type": "system", "text": "파티 인원(4명)이 가득 찼습니다."})
                        continue

                    party["members"].append(player_id)
                    p["party_id"] = ptid
                    await send_party_update(ptid)
                    await broadcast_online_list()
                    for mid in party["members"]:
                        mws = connected_clients.get(mid)
                        if mws:
                            await mws.send_json({"type": "system", "text": f"🤝 [{username}]님이 파티에 합류했습니다!"})

                elif action == "leave":
                    await remove_from_party(player_id)
                    await broadcast_online_list()

            elif msg_type == "chat":
                now = time.time()
                if now - p["last_chat"] < 0.4:
                    continue
                text = str(data.get("text", "")).strip()[:120]
                if not text:
                    continue
                p["last_chat"] = now

                if text.startswith("/w ") or text.startswith("/귓 "):
                    parts = text.split(" ", 2)
                    if len(parts) < 3 or not parts[2].strip():
                        await websocket.send_json({"type": "system", "text": "사용법: /w 닉네임 보낼내용"})
                        continue
                    target_name = parts[1].strip()
                    w_msg = parts[2].strip()

                    target_pid, target_p = None, None
                    for pid_cand, cand in players_state.items():
                        if cand["username"].lower() == target_name.lower():
                            target_pid, target_p = pid_cand, cand
                            break

                    if not target_p:
                        await websocket.send_json({"type": "system", "text": f"'{target_name}'님은 현재 접속 중이 아닙니다."})
                        continue
                    if target_pid == player_id:
                        await websocket.send_json({"type": "system", "text": "본인에게는 귓속말을 보낼 수 없습니다."})
                        continue

                    w_payload = {"type": "chat", "channel": "whisper", "sender": username, "target": target_p["username"], "text": w_msg}
                    await websocket.send_json(w_payload)
                    target_ws = connected_clients.get(target_pid)
                    if target_ws:
                        await target_ws.send_json(w_payload)
                    continue

                channel = data.get("channel", "zone")
                if text.startswith("/all "):
                    channel = "global"
                    text = text[5:].strip()
                elif text.startswith("/p "):
                    channel = "party"
                    text = text[3:].strip()
                elif text.startswith("/g "):
                    channel = "guild"
                    text = text[3:].strip()
                if not text:
                    continue

                if channel == "party":
                    if not p["party_id"] or p["party_id"] not in parties_state:
                        await websocket.send_json({"type": "system", "text": "소속된 파티가 없습니다."})
                        continue
                    p_payload = {"type": "chat", "channel": "party", "sender": username, "text": text}
                    for mid in parties_state[p["party_id"]]["members"]:
                        mws = connected_clients.get(mid)
                        if mws:
                            await mws.send_json(p_payload)
                elif channel == "guild":
                    if not p["guild_id"]:
                        await websocket.send_json({"type": "system", "text": "소속된 길드가 없습니다."})
                        continue
                    g_payload = {"type": "chat", "channel": "guild", "sender": username, "text": text}
                    for cand_id, cand_p in list(players_state.items()):
                        if cand_p.get("guild_id") == p["guild_id"]:
                            gws = connected_clients.get(cand_id)
                            if gws:
                                await gws.send_json(g_payload)
                elif channel == "global":
                    await broadcast_all({"type": "chat", "channel": "global", "sender": username, "text": text})
                else:
                    await broadcast_to_zone(p["zone"], {
                        "type": "chat", "channel": "zone", "sender": username, "sender_id": player_id, "text": text
                    })

    except WebSocketDisconnect:
        if connected_clients.get(player_id) is websocket:
            await cleanup_disconnected_player(player_id)
            await broadcast_online_list()