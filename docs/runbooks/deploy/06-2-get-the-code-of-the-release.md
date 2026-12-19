### 2. Get the code of the release

```bash
sudo install -d -o deploy -g deploy /opt/vijor-erp && cd /opt/vijor-erp
git clone <repository-url> . && git checkout <release-tag>        # when the GitHub repository exists (go-live A)
# without GitHub: copy the git bundle made on the build host
#   build host: git bundle create /tmp/vijor-<tag>.bundle <release-tag>; scp /tmp/vijor-<tag>.bundle deploy@<host>:/tmp/
#   host:       git clone /tmp/vijor-<tag>.bundle /opt/vijor-erp && cd /opt/vijor-erp && git checkout <release-tag>
```

