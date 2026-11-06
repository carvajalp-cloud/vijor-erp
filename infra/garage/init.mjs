#!/usr/bin/env node
// garage-init: one-shot, idempotent. Assigns the single node to the layout, imports the
// S3 key the services use, creates the buckets and grants the key on them (Garage admin API v2).
const url = process.env.GARAGE_ADMIN_URL ?? "http://garage:3903";
const token = process.env.GARAGE_ADMIN_TOKEN;
const accessKeyId = process.env.S3_ACCESS_KEY;
const secretAccessKey = process.env.S3_SECRET_KEY;
const buckets = (process.env.S3_BUCKETS ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
const capacity = Number(process.env.GARAGE_CAPACITY_BYTES ?? 21_474_836_480);

if (!token || !accessKeyId || !secretAccessKey) {
  console.error("garage-init: GARAGE_ADMIN_TOKEN, S3_ACCESS_KEY and S3_SECRET_KEY are required");
  process.exit(2);
}
if (!/^GK[0-9a-f]{24}$/.test(accessKeyId) || !/^[0-9a-f]{64}$/.test(secretAccessKey)) {
  console.error("garage-init: S3_ACCESS_KEY must be GK + 24 hex chars and S3_SECRET_KEY 64 hex chars");
  process.exit(2);
}

async function api(method, op, body) {
  const res = await fetch(`${url}/v2/${op}`, {
    method,
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  if (!res.ok) throw new Error(`${op}: HTTP ${res.status} ${typeof json === "string" ? json : JSON.stringify(json)}`);
  return json;
}

// 1. wait for the admin API
let status;
for (let i = 0; i < 45 && !status; i++) {
  try {
    status = await api("GET", "GetClusterStatus");
  } catch {
    await new Promise((r) => setTimeout(r, 2000));
  }
}
if (!status) {
  console.error("garage-init: admin API not reachable");
  process.exit(1);
}
const node = status.nodes[0];
console.log(`garage-init: node ${node.id.slice(0, 16)}… up=${node.isUp}`);

// 2. layout (single node, one zone)
const layout = await api("GET", "GetClusterLayout");
if (!layout.roles.some((r) => r.id === node.id)) {
  await api("POST", "UpdateClusterLayout", { roles: [{ id: node.id, zone: "dc1", capacity, tags: ["single"] }] });
  const applied = await api("POST", "ApplyClusterLayout", { version: layout.version + 1 });
  console.log(`garage-init: layout v${applied.layout.version} applied (${capacity} bytes)`);
} else {
  console.log(`garage-init: layout v${layout.version} already assigned`);
}

// 3. the services' access key
const keys = await api("GET", "ListKeys");
if (!keys.some((k) => k.id === accessKeyId)) {
  await api("POST", "ImportKey", { accessKeyId, secretAccessKey, name: "vijor-services" });
  console.log("garage-init: access key imported");
} else {
  console.log("garage-init: access key already present");
}

// 4. buckets + grants
const existing = await api("GET", "ListBuckets");
for (const name of buckets) {
  let id = existing.find((b) => b.globalAliases.includes(name))?.id;
  if (!id) {
    const created = await api("POST", "CreateBucket", { globalAlias: name });
    id = created.id;
    console.log(`garage-init: bucket ${name} created`);
  }
  await api("POST", "AllowBucketKey", { bucketId: id, accessKeyId, permissions: { read: true, write: true, owner: true } });
}
console.log(`garage-init: ${buckets.length} buckets ready (${buckets.join(", ")})`);
