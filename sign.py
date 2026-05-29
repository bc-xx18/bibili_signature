"""
B站（Bilibili）Wbi 签名算法 - Python 实现
"""

import hashlib
import time
import urllib.parse
from typing import Optional

import httpx


MIXIN_KEY_ENC_TAB = [
    46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35,
    27, 43, 5, 49, 33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13,
    37, 48, 7, 16, 24, 55, 40, 61, 26, 17, 0, 1, 60, 51, 30, 4,
    22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11, 36, 20, 52, 34, 44,
]

_mixin_key: Optional[str] = None
_key_expire_at: float = 0.0


# ---------- 工具函数 ----------
def _extract_key_from_url(url: str) -> str:
    """
    从 URL 字符串中提取文件名（不含后缀）
    例如 "https://i0.hdslb.com/bfs/wbi/7cd084941338484aae1ad9425b84077a.png"
      → "7cd084941338484aae1ad9425b84077a"
    """
    filename = url.rsplit("/", 1)[-1]
    return filename.rsplit(".", 1)[0]


def _get_mixin_key(raw_key: str) -> str:
    """用混排表重排 64 位 raw_key，返回前 32 位 mixin_key"""
    return "".join(raw_key[MIXIN_KEY_ENC_TAB[i]] for i in range(32))


# ---------- 获取 / 刷新密钥 ----------
async def refresh_key() -> str:
    """
    从 B站 nav 接口拉取最新的 img_key 和 sub_key，生成 mixin_key 并缓存
    建议在程序启动时调用一次，后续 sign() 会自动使用缓存的密钥
    """
    global _mixin_key, _key_expire_at

    headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
        "Referer": "https://www.bilibili.com/",
    }

    async with httpx.AsyncClient() as client:
        resp = await client.get(
            "https://api.bilibili.com/x/web-interface/nav",
            headers=headers,
        )
        data = resp.json()

    wbi_img = data.get("data", {}).get("wbi_img", {})
    img_url = wbi_img.get("img_url")
    sub_url = wbi_img.get("sub_url")

    if not img_url or not sub_url:
        raise RuntimeError("nav 接口未返回 wbi_img_url，可能是接口改版或需要登录")

    img_key = _extract_key_from_url(img_url)
    sub_key = _extract_key_from_url(sub_url)
    raw_key = img_key + sub_key               # 64 位原始密钥
    _mixin_key = _get_mixin_key(raw_key)      # 混排后取前 32 位

    # B站密钥通常在一段时间内不变，这里缓存 4 小时
    _key_expire_at = time.time() + 4 * 60 * 60

    return _mixin_key


# ---------- 签名函数 ----------
def sign(params: dict) -> dict:
    """
    对请求参数进行 Wbi 签名

    Args:
        params: 需要签名的参数字典，例如 {"keyword": "test", "page": 1}

    Returns:
        {"w_rid": str, "wts": int} 签名结果，附加到请求参数中即可
    """
    if _mixin_key is None:
        raise RuntimeError("mixin_key 未初始化，请先调用 await refresh_key()")
    if time.time() > _key_expire_at:
        raise RuntimeError("mixin_key 已过期，请重新调用 await refresh_key()")

    # 1. 按 key 字典序排序，拼接为 query_string
    sorted_keys = sorted(params.keys())
    query_parts = []
    for k in sorted_keys:
        if k in ("w_rid", "wts"):          # 过滤签名参数，防止重复签名
            continue
        query_parts.append(
            f"{urllib.parse.quote(str(k))}={urllib.parse.quote(str(params[k]))}"
        )
    query_string = "&".join(query_parts)

    # 2. 拼接 mixin_key
    raw = query_string + _mixin_key

    # 3. 计算 MD5 → 32 位小写十六进制
    w_rid = hashlib.md5(raw.encode("utf-8")).hexdigest()

    # 4. 当前秒级时间戳
    wts = int(time.time())

    return {"w_rid": w_rid, "wts": wts}

# 使用示例
async def main():
    # 第一步：刷新密钥（只需在程序启动时调用一次）
    await refresh_key()
    print("密钥已刷新")

    # 第二步：签名
    params = {"keyword": "崩坏3", "page": 1}
    signed = sign(params)
    print("签名结果:", signed)

    # 第三步：将签名附加到请求中，发起 API 调用
    all_params = {**params, **signed}
    qs = urllib.parse.urlencode(all_params)
    print("完整请求参数:", qs)


if __name__ == "__main__":
    import asyncio
    asyncio.run(main())
