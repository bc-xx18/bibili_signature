/**
 * B站（Bilibili）Wbi 签名算法 - Node.js 实现
 *
 * 使用方式：
 *   const { sign, refreshKey } = require('./sign.js');
 *   await refreshKey();  // 首次或密钥过期时调用
 *   const result = sign({ keyword: '崩坏3', page: 1 });
 *   // => { w_rid: 'abc123...', wts: 1712345678 }
 */

const crypto = require('crypto');

// ---------- 混排表 ----------
// 从 B站前端 JS 提取，用于将 64 位 raw_key 重排后取前 32 位作为 mixin_key
// 此表偶尔会变，如果签名校验失败，需重新从前端提取
const MIXIN_KEY_ENC_TAB = [
  46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35,
  27, 43, 5, 49, 33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13,
  37, 48, 7, 16, 24, 55, 40, 61, 26, 17, 0, 1, 60, 51, 30, 4,
  22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11, 36, 20, 52, 34, 44,
];

// ---------- 缓存 ----------
let _mixinKey = null;           // 32 位混排密钥
let _keyExpireAt = 0;           // 过期时间戳（毫秒）

// ---------- 工具函数 ----------

/**
 * 从 URL 字符串中提取文件名（不含后缀）
 * 例如 "https://i0.hdslb.com/bfs/wbi/7cd084941338484aae1ad9425b84077a.png"
 *   → "7cd084941338484aae1ad9425b84077a"
 */
function extractKeyFromUrl(url) {
  // 取最后一个 '/' 之后、'.' 之前的部分
  const filename = url.split('/').pop();
  return filename.split('.')[0];
}

/**
 * 用混排表重排 64 位 raw_key，返回前 32 位 mixin_key
 */
function getMixinKey(rawKey) {
  const result = new Array(32);
  for (let i = 0; i < 32; i++) {
    result[i] = rawKey[MIXIN_KEY_ENC_TAB[i]];
  }
  return result.join('');
}

// ---------- 获取 / 刷新密钥 ----------

/**
 * 从 B站 nav 接口拉取最新的 img_key 和 sub_key，生成 mixin_key 并缓存
 * 建议在程序启动时调用一次，后续 sign() 会自动使用缓存的密钥
 */
async function refreshKey() {
  try {
    const res = await fetch('https://api.bilibili.com/x/web-interface/nav', {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        Referer: 'https://www.bilibili.com/',
      },
    });
    const json = await res.json();

    const imgUrl = json?.data?.wbi_img?.img_url;
    const subUrl = json?.data?.wbi_img?.sub_url;

    if (!imgUrl || !subUrl) {
      throw new Error('nav 接口未返回 wbi_img_url，可能是接口改版或需要登录');
    }

    const imgKey = extractKeyFromUrl(imgUrl);
    const subKey = extractKeyFromUrl(subUrl);
    const rawKey = imgKey + subKey;              // 64 位原始密钥
    _mixinKey = getMixinKey(rawKey);             // 混排后取前 32 位

    // B站密钥通常在一段时间内不变，这里缓存 4 小时
    _keyExpireAt = Date.now() + 4 * 60 * 60 * 1000;

    return _mixinKey;
  } catch (err) {
    throw new Error(`刷新 Wbi 密钥失败: ${err.message}`);
  }
}

// ---------- 签名函数 ----------

/**
 * 对请求参数进行 Wbi 签名
 *
 * @param {Object} params - 需要签名的参数字典，例如 { keyword: 'test', page: 1 }
 * @returns {{ w_rid: string, wts: number }} 签名结果，附加到请求参数中即可
 */
function sign(params) {
  if (!_mixinKey) {
    throw new Error('mixin_key 未初始化，请先调用 await refreshKey()');
  }
  if (Date.now() > _keyExpireAt) {
    throw new Error('mixin_key 已过期，请重新调用 await refreshKey()');
  }

  // 1. 按 key 字典序排序，拼接为 query_string
  const sortedKeys = Object.keys(params).sort();
  const queryParts = sortedKeys.map((k) => {
    // 过滤掉 w_rid / wts，防止重复签名
    if (k === 'w_rid' || k === 'wts') return null;
    return `${encodeURIComponent(k)}=${encodeURIComponent(params[k])}`;
  }).filter(Boolean);
  const queryString = queryParts.join('&');

  // 2. 拼接 mixin_key
  const raw = queryString + _mixinKey;

  // 3. 计算 MD5 → 32 位小写十六进制
  const w_rid = crypto.createHash('md5').update(raw).digest('hex');

  // 4. 当前秒级时间戳
  const wts = Math.floor(Date.now() / 1000);

  return { w_rid, wts };
}

// ---------- 导出 ----------
module.exports = { sign, refreshKey };

// ---------- 使用示例 ----------
async function main() {
  // 第一步：刷新密钥（只需在程序启动时调用一次）
  await refreshKey();
  console.log('密钥已刷新');

  // 第二步：签名
  const params = { keyword: '崩坏3', page: 1 };
  const signed = sign(params);
  console.log('签名结果:', signed);

  // 第三步：将签名附加到请求中，发起 API 调用
  const allParams = { ...params, ...signed };
  const qs = Object.entries(allParams)
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join('&');
  console.log('完整请求参数:', qs);

  // 示例：调用 B站搜索接口
  // const resp = await fetch(`https://api.bilibili.com/x/web-interface/search/type?${qs}`);
  // const data = await resp.json();
}

// 如果直接运行此脚本，则执行示例
if (require.main === module) {
  main().catch(console.error);
}
