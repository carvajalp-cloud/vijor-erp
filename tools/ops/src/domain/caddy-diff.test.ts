import { describe, expect, it } from "vitest";

import { compareHostCaddyfiles, GLOBAL_KEY, hostsOfKey, siteBlocks } from "./caddy-diff.js";

// Shape of the host Caddyfile (holding page + legacy redirects), with made-up content.
const CURRENT = `# Host Caddy — holding page and redirects
{
	email ops@example.invalid
}

(common) {
	encode gzip
}

vijornetworks.com {
	import common
	root * /srv/holding
	file_server
}

www.vijornetworks.com, vilmia.com, www.vilmia.com, lajavrac.com, www.lajavrac.com {
	redir https://vijornetworks.com{uri} permanent # keep
	header {
		-Server
	}
}

http:// {
	respond "{http.request.host}" 404
}
`;

const NEW_APEX = `vijornetworks.com {
	reverse_proxy 127.0.0.1:8088
}`;
const cutover = (extra = ""): string => CURRENT.replace(/vijornetworks\.com \{\n\timport common\n\troot \* \/srv\/holding\n\tfile_server\n\}/, NEW_APEX) + extra;
const OPTS = { replaceable: ["vijornetworks.com"] };
const codes = (cur: string, next: string): string[] => compareHostCaddyfiles(cur, next, OPTS).map((f) => `${f.code}:${f.path}`);

describe("siteBlocks", () => {
  it("parses global options, snippets and site blocks", () => {
    const b = siteBlocks(CURRENT);
    expect([...b.keys()]).toEqual([GLOBAL_KEY, "(common)", "vijornetworks.com", "www.vijornetworks.com, vilmia.com, www.vilmia.com, lajavrac.com, www.lajavrac.com", "http://"]);
    expect(b.get("http://")).toBe('http:// {\n\trespond "{http.request.host}" 404\n}');
  });
  it("multi-line addresses, one-line blocks, top-level lines, duplicates and unterminated blocks", () => {
    const b = siteBlocks('import extra.caddy\na.example,\n  b.example {\n  respond "x"\n}\n:8081 { respond /healthz "ok" 200 }\nc.example {\n}\nc.example {\n}\nd.example {\n  respond "y"');
    expect([...b.keys()]).toEqual(["line:import extra.caddy", "a.example, b.example", ":8081", "c.example", "c.example#2", "d.example"]);
    expect(hostsOfKey("https://A.example:443/path, http://b.example")).toEqual(["a.example", "b.example"]);
  });
});

describe("compareHostCaddyfiles (CONTRACT §13.1.13)", () => {
  it("T-CDF1 identical files", () => {
    expect(codes(CURRENT, CURRENT)).toEqual([]);
    expect(codes(CURRENT, cutover())).toEqual([]);
  });
  it("T-CDF2 the lajavrac block changed", () => {
    const next = cutover().replace("permanent # keep", "permanent");
    expect(codes(CURRENT, next)).toEqual(["changed_block:www.vijornetworks.com, vilmia.com, www.vilmia.com, lajavrac.com, www.lajavrac.com"]);
  });
  it("T-CDF3 a block removed", () => {
    const next = cutover().replace(/http:\/\/ \{\n\trespond "\{http.request.host\}" 404\n\}\n/, "");
    expect(codes(CURRENT, next)).toEqual(["missing_block:http://"]);
  });
  it("T-CDF4 a new block under vijornetworks.com is allowed", () => {
    expect(codes(CURRENT, cutover("\nerp.vijornetworks.com, portal.vijornetworks.com {\n\treverse_proxy 127.0.0.1:8088\n}\n"))).toEqual([]);
  });
  it("T-CDF5 a new block for another host is refused", () => {
    expect(codes(CURRENT, cutover("\nexample.com {\n\trespond 200\n}\n"))).toEqual(["unexpected_block:example.com"]);
    expect(codes(CURRENT, cutover("\n(newsnippet) {\n\tencode zstd\n}\n"))).toEqual(["unexpected_block:(newsnippet)"]);
  });
  it("T-CDF6 global options changed", () => {
    const next = cutover().replace("email ops@example.invalid", "email other@example.invalid");
    expect(codes(CURRENT, next)).toEqual([`changed_block:${GLOBAL_KEY}`]);
    expect(codes(CURRENT, cutover().replace("encode gzip", "encode zstd"))).toEqual(["changed_block:(common)"]);
  });
  it("T-CDF7 the apex combined with another host", () => {
    const combined = "vijornetworks.com, www.vijornetworks.com {\n\troot * /srv\n}\n";
    expect(codes(combined, combined)).toEqual(["combined_block:vijornetworks.com, www.vijornetworks.com"]);
  });
});
