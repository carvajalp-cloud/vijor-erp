### 10. Web warm-up pass (after every web deploy)

The web image is built with `CATALOGO_URL=http://catalogo.invalid`, so prerendered pages hold the explicit fallback
until ISR regenerates them (critique M5). Request every sitemap URL twice so the next visitor gets fresh pages:

```bash
for i in 1 2; do
  curl -fsS https://<apex>/sitemap.xml | grep -oE '<loc>[^<]+' | sed 's/<loc>//' | while read -r u; do
    curl -s -o /dev/null -w "%{http_code} $u\n" "$u"; done; sleep 10
done
```

