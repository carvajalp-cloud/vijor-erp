#!/usr/bin/env node
// IndexNow (Bing, Yandex, Seznam…): tells the engines which URLs are new or changed.
// Usage: node tools/seo/indexnow.mjs [--all | url ...]
//   --all      every URL of the live sitemap
//   url ...    only these (absolute URLs on the site host)
// The key file is served by apps/web/public/<KEY>.txt. Run it after each deploy, from any machine with internet.
const HOST = "vijornetworks.com";
const KEY = "4c54b7841d1fc3e13370c5ab1bfb8ba8";

const args = process.argv.slice(2);
let urls = args.filter((a) => !a.startsWith("--"));
if (args.includes("--all")) {
  const xml = await (await fetch(`https://${HOST}/sitemap.xml`)).text();
  urls = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
}
if (urls.length === 0) {
  console.error("usage: indexnow.mjs --all | <url> ...");
  process.exit(2);
}
const keyCheck = await fetch(`https://${HOST}/${KEY}.txt`);
if (!keyCheck.ok || (await keyCheck.text()).trim() !== KEY) {
  console.error(`key file https://${HOST}/${KEY}.txt is not served; deploy first`);
  process.exit(1);
}
const res = await fetch("https://api.indexnow.org/indexnow", {
  method: "POST",
  headers: { "content-type": "application/json; charset=utf-8" },
  body: JSON.stringify({ host: HOST, key: KEY, keyLocation: `https://${HOST}/${KEY}.txt`, urlList: urls }),
});
console.log(`IndexNow: ${urls.length} URL(s) → HTTP ${res.status} ${res.statusText}`);
process.exit(res.status === 200 || res.status === 202 ? 0 : 1);
