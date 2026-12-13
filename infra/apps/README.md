# Apps VM: the door to the núcleo (O2)

Topology T3 on Oracle (spec 2026-12-12, sections 6 and 8):

```
visitor ─TLS─> Cloudflare ─tunnel─> cloudflared (apps VM, host network)
        ─http 127.0.0.1:8080─> puerta (Caddy, this folder)
        ─mTLS 10.20.1.182:8443─> edge (núcleo) ─> erp / portal / tecnico / keycloak / api routes
```

- The núcleo accepts only `:8443`, only from the apps VM (NSG `nsg-core`), and only with a client certificate signed by the Vijor CA.
- The edge's plain listener (8088) is published on loopback once mTLS is live.
- Certificates come from `mtls-certs.sh`. The CA key (`ca.key`) lives only in OneDrive (`Servidores\_acceso-ssh\oracle-vijor\mtls\vijor-puerta-ca.tgz`), never on a server.
- The leaf certificates (`server.*`, `client.*`) expire after 825 days. The first pair expires on 2029-03-17.

| File | Where | Owner / mode |
|---|---|---|
| `edge_mtls_ca.crt`, `edge_mtls_server.crt`, `edge_mtls_server.key` | núcleo: `~/vijor-erp/infra/compose/secrets/<env>/` | 10001, 400 |
| `ca.crt`, `client.crt`, `client.key` | apps VM: `~/puerta-secrets/` | 10001, 400 |

## Switch-over (with the owner's «aprobado»)

1. **On the núcleo:** add `EDGE_MTLS_PUBLISH=10.20.1.182:8443:8443` to `.env.<env>`, keep `EDGE_HTTP_PUBLISH=10.20.1.182:8088:8088`, then recreate the edge with the new image.
2. **On the apps VM:** `NUCLEO_MTLS_ADDR=10.20.1.182:8443 docker compose -f infra/apps/compose.yml up -d`. Check it with `curl -H 'Host: erp.vijornetworks.com' http://127.0.0.1:8080/login`, which must return 200.
3. **In Cloudflare:** change the tunnel `vijor-oracle` ingress service of every hostname to `http://127.0.0.1:8080`, keeping `httpHostHeader`.
4. **Check from outside:** erp, portal, tecnico, id and api.
5. **On the núcleo:** set `EDGE_HTTP_PUBLISH=127.0.0.1:8088:8088`, recreate the edge, and drop the 8088 rule of `nsg-core`.

**Back out:** point the tunnel ingress back to `http://10.20.1.182:8088`, and publish 8088 on the private IP again if step 5 was done.

## cloudflared

cloudflared runs as its own container:

```
docker run -d --name cloudflared --network host --restart unless-stopped \
  -v /home/ubuntu/tunnel/tunnel.token:/token:ro cloudflare/cloudflared:latest \
  tunnel --no-autoupdate run --token-file /token
```

The token file belongs to 65532 with mode 400. The tunnel is remotely managed, so its ingress is edited through the Cloudflare API or dashboard.
