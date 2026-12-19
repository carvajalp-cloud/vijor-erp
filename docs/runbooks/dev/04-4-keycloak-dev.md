## 4. Keycloak (dev)
`http://localhost:8080/admin` with `KEYCLOAK_ADMIN` / `KEYCLOAK_ADMIN_PASSWORD` from `.env`. Realm `vijor` is imported on first start from `infra/keycloak/realm-vijor.json` (clients `erp`, `portal`, `tecnico`; roles `admin ventas tecnico coordinador contador cliente`). Create a user, assign `admin`, and get a token for the API:
```
curl -s -X POST http://localhost:8080/realms/vijor/protocol/openid-connect/token \
  -d client_id=erp -d grant_type=password -d username=<user> -d password=<pass> | jq -r .access_token
```
(`erp` is a public PKCE client; the password grant is disabled by default — enable *Direct access grants* on the client only in dev if you need curl tokens.)

