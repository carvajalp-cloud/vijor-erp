### 9. Catalogue seed (staging and prod, once)

The catalogue (plans, add-ons, prices v2, the 26 content flags) is created by catalogo's seed; every flag starts
**OFF** and the seed never switches one.

```bash
bash infra/compose/vijor.sh prod run --rm --no-deps catalogo node dist/seed.js
bash infra/compose/vijor.sh prod exec -T catalogo wget -qO- http://127.0.0.1:3000/api/v1/flags | grep -o '"implemented":true' | wc -l   # 0
# standalone republish so ventas and the other read models get the catalogue (catalogo + mesa extra-visit
# republish; nothing is deployed and no pre-deploy backup is taken):
bash infra/deploy/deploy.sh prod <current tag> --only post --yes          # add --republish-clientes to rebuild clientes' read models too
```

Then the owner switches flags one by one only when each prerequisite is true in that environment
(`go-live-checklist.md` G). (The seed command `vijor.sh <env> run --rm --no-deps catalogo node dist/seed.js` and the
`--only post` republish were proven in the Phase-7 local rehearsal.)

