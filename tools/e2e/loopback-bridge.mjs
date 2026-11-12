// Loopback bridge for the Playwright container under Docker Desktop (WSL integration).
// With Docker Desktop, `docker run --network host` is the network of Docker Desktop's VM, not of the WSL distro, so
// `localhost:<port>` inside the container does not reach the services, apps and Keycloak that listen in the distro.
// This bridge listens on the container's own loopback (127.0.0.1 and ::1) for every port in E2E_BRIDGE_PORTS and pipes
// each connection to E2E_BRIDGE_TARGET (default host.docker.internal), which Docker Desktop routes to the Windows host;
// Windows forwards localhost ports to the WSL distro. URLs stay `http://localhost:<port>` everywhere (cookies, Keycloak
// redirect URIs, issuer), so the suites run unchanged. Started by tools/e2e/run-e2e.sh; dev/test only.
//
// The Windows → WSL relay sometimes accepts a connection and drops it before answering (ERR_EMPTY_RESPONSE / socket
// hang up). While the upstream has sent no byte back, the bridge reconnects and replays what the client sent (at most
// RETRIES times, short back-off); once a byte came back the connection is a plain pipe.
import net from "node:net";

const target = process.env.E2E_BRIDGE_TARGET || "host.docker.internal";
const ports = (process.env.E2E_BRIDGE_PORTS || "").split(/[\s,]+/).filter(Boolean).map(Number);
const RETRIES = Number(process.env.E2E_BRIDGE_RETRIES || 4);

function bridge(client, port) {
  const sent = [];
  let answered = false;
  let clientEnded = false;
  let upstream = null;
  let attempt = 0;
  let closed = false;
  const closeAll = () => {
    if (closed) return;
    closed = true;
    client.destroy();
    upstream?.destroy();
  };
  const connect = () => {
    attempt += 1;
    const up = net.connect({ host: target, port });
    upstream = up;
    up.setNoDelay(true);
    up.on("connect", () => {
      for (const chunk of sent) up.write(chunk);
      if (clientEnded) up.end();
    });
    up.on("data", (d) => {
      answered = true;
      client.write(d);
    });
    up.on("end", () => {
      if (answered) client.end();
    });
    up.on("close", () => {
      if (up !== upstream || closed) return;
      if (!answered && attempt <= RETRIES && !client.destroyed) {
        setTimeout(connect, 150 * attempt);
        return;
      }
      if (!answered) closeAll();
      else client.end();
    });
    up.on("error", () => {
      /* handled on close */
    });
  };
  client.setNoDelay(true);
  client.on("data", (d) => {
    if (!answered) sent.push(d);
    if (upstream && !upstream.connecting && !upstream.destroyed) upstream.write(d);
  });
  client.on("end", () => {
    clientEnded = true;
    if (upstream && !upstream.connecting && !upstream.destroyed) upstream.end();
  });
  client.on("error", closeAll);
  client.on("close", () => {
    closed = true;
    upstream?.destroy();
  });
  connect();
}

function listen(port, host) {
  const server = net.createServer((client) => bridge(client, port));
  server.on("error", (err) => {
    if (host === "127.0.0.1") console.error(`bridge ${host}:${port}: ${err.message}`);
  });
  server.listen({ port, host, ipv6Only: host === "::1" });
}

for (const port of ports) {
  listen(port, "127.0.0.1");
  listen(port, "::1");
}
console.log(`e2e bridge: localhost:{${ports.join(",")}} → ${target} (retries ${RETRIES})`);
