### 1. Prepare the host (once per host)

```bash
# OS: Ubuntu 24.04 LTS (or the owner's standard). Clock in UTC with NTP (Panamá time is computed by the code).
sudo timedatectl set-timezone UTC && sudo timedatectl set-ntp true && timedatectl status | grep -E 'synchronized|Time zone'
# Docker Engine + Compose plugin from Docker's apt repository (record the versions in the go-live checklist A):
docker version --format '{{.Server.Version}}'; docker compose version --short     # Engine ≥ 27, Compose ≥ 2.29
# Mark the host: vijor.sh refuses anything but `config` unless this file names the environment.
echo prod | sudo tee /etc/vijor-host      # or: echo staging | sudo tee /etc/vijor-host
# A non-root deploy user in the docker group; SSH by key only:
sudo adduser --disabled-password deploy && sudo usermod -aG docker deploy
sudo sed -i 's/^#\?PasswordAuthentication .*/PasswordAuthentication no/' /etc/ssh/sshd_config && sudo systemctl reload ssh
sudo apt-get install -y fail2ban unattended-upgrades
```

**Firewall (T1, new host):** inbound 80 and 443 from anywhere, 22 only from the allow-listed admin IPs (go-live O10).
Docker publishes only the edge (`80:80`, `443:443`); no other container publishes a port (compose rule R7).

```bash
sudo ufw default deny incoming && sudo ufw default allow outgoing
sudo ufw allow 80/tcp && sudo ufw allow 443/tcp
sudo ufw allow from <admin-cidr> to any port 22 proto tcp
sudo ufw enable && sudo ufw status verbose
```

**Firewall (T2, the existing host behind its Caddy):** the host Caddy stays the only listener on 80/443; the edge
container publishes only `127.0.0.1:8088`. In T2 erp, portal, tecnico, web and clientes reach `https://id.<apex>`
through `host-gateway` (overlay `topology-t2.yml`), so **the Docker bridge must reach the host on 443**:

```bash
# the bridge of the vijor-prod "edge"/"backend" networks lives in 172.16.0.0/12; allow it to the host's 443 only
sudo ufw allow from 172.16.0.0/12 to any port 443 proto tcp
# check from a container after the first `up`:
bash infra/compose/vijor.sh prod exec -T erp wget -qO- --spider https://id.<apex>/realms/vijor/.well-known/openid-configuration && echo OK
```

**IPv6 (T1):** without Docker IPv6, docker-proxy rewrites IPv6 client addresses and every IPv6 visitor shares one
rate-limit key. Either enable IPv6 in `/etc/docker/daemon.json` (`"ipv6": true`, `"fixed-cidr-v6": "<prefix>"`) and
restart Docker before the first `up`, or publish **no AAAA** record for the apex and the subdomains (default, go-live O15).

