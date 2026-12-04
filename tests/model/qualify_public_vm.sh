#!/bin/bash
# Le runner héberge une VM dédiée et le registre de la recette DIST-01.
set -euo pipefail
: "${RUNNER_TEMP:?}" "${GEMAPI_TEST_REGISTRY_PORT:?}" "${GEMAPI_TEST_UBUNTU_MIRROR:?}"
checkout=$PWD
work=$(mktemp -d "$RUNNER_TEMP/gemapi-public.XXXXXX")
cd "$work"
image=noble-server-cloudimg-amd64.img
base=https://cloud-images.ubuntu.com/noble/current
for file in SHA256SUMS SHA256SUMS.gpg "$image"; do
    curl -fsS --retry 4 -o "$file" "$base/$file"
done
gpgv --keyring /usr/share/keyrings/ubuntu-cloudimage-keyring.gpg SHA256SUMS.gpg SHA256SUMS
awk -v img="$image" '$2 == "*"img || $2 == img' SHA256SUMS | sha256sum --strict -c -
qemu-img resize "$image" 24G
ssh-keygen -q -t ed25519 -N '' -f vm-key
cat > user-data <<CLOUD
#cloud-config
ssh_authorized_keys:
  - $(cat vm-key.pub)
CLOUD
echo 'instance-id: gemapi-https-test' > meta-data
cloud-localds seed.img user-data meta-data
ssh_port=22071
tls_port=24471
accel=tcg
cpu=max
if [ -c /dev/kvm ]; then sudo setfacl -m "u:$(id -un):rw" /dev/kvm; accel=kvm; cpu=host; fi
cp /usr/share/OVMF/OVMF_VARS_4M.fd vars.fd
qemu-system-x86_64 -accel "$accel" -cpu "$cpu" -m 3584 -smp 2 \
    -drive if=pflash,format=raw,readonly=on,file=/usr/share/OVMF/OVMF_CODE_4M.fd \
    -drive if=pflash,format=raw,file=vars.fd -drive "if=virtio,file=$image,format=qcow2" \
    -drive if=virtio,file=seed.img,format=raw -nic "user,model=virtio-net-pci,hostfwd=tcp:127.0.0.1:$ssh_port-:22,hostfwd=tcp:127.0.0.1:$tls_port-:443" \
    -display none -serial file:console.log -monitor none -daemonize -pidfile vm.pid
trap 'kill "$(cat vm.pid)" 2>/dev/null || true' EXIT
ssh_args=(-i vm-key -o BatchMode=yes -o ConnectTimeout=3 -o StrictHostKeyChecking=accept-new -o "UserKnownHostsFile=$work/known_hosts")
guest() { ssh "${ssh_args[@]}" -p "$ssh_port" ubuntu@127.0.0.1 "$@"; }
copy() { scp -q "${ssh_args[@]}" -P "$ssh_port" "$@" ubuntu@127.0.0.1:; }
for _ in {1..120}; do guest true 2>/dev/null && break; sleep 3; done
guest 'cloud-init status --wait'
for suite in noble noble-updates noble-security; do
    echo "deb [signed-by=/usr/share/keyrings/ubuntu-archive-keyring.gpg] https://$GEMAPI_TEST_UBUNTU_MIRROR/ubuntu $suite main restricted universe multiverse"
done > runner.list
copy runner.list
guest 'sudo install -m 644 runner.list /etc/apt/sources.list.d/runner.list &&
    sudo mv /etc/apt/sources.list.d/ubuntu.sources /etc/apt/ubuntu.sources.original &&
    sudo apt-get -o Acquire::Retries=3 update -q &&
    sudo env DEBIAN_FRONTEND=noninteractive apt-get install -y docker.io docker-compose-v2 postgresql-16-postgis-3 postgresql-16 libjson-perl &&
    sudo usermod -aG docker ubuntu'
# Le Caddy officiel conserve son binaire et le fichier de routes du kit.
# Seul son émetteur est remplacé par la CA de la VM pour cet essai hors DNS public.
cat > Dockerfile <<'DOCKER'
FROM caddy:2-alpine
COPY run-local-ca /usr/local/bin/
ENTRYPOINT ["/usr/local/bin/run-local-ca"]
DOCKER
cat > run-local-ca <<'CADDY'
#!/bin/sh
set -eu
{ printf '{\n local_certs\n}\n'; cat /etc/caddy/Caddyfile; } > /tmp/CI.Caddyfile
exec caddy run --adapter caddyfile --config /tmp/CI.Caddyfile
CADDY
chmod 755 run-local-ca
docker build -q -t gemapi-ci-caddy:vm -f Dockerfile - < <(tar -cf - Dockerfile run-local-ca)
docker save gemapi-ci-caddy:vm | guest 'docker load && docker tag gemapi-ci-caddy:vm caddy:2-alpine'
copy "$RUNNER_TEMP/public-kits/"*.tar.gz "$checkout/tests/model/public_guest.sh"
registry_port=$GEMAPI_TEST_REGISTRY_PORT
# Le registre 127.0.0.1 du manifeste reste privé aux deux machines jetables.
ssh "${ssh_args[@]}" -p "$ssh_port" -fNT -o ExitOnForwardFailure=yes \
    -R "127.0.0.1:$registry_port:127.0.0.1:$registry_port" ubuntu@127.0.0.1
guest bash public_guest.sh install "$registry_port"
old_boot=$(guest cat /proc/sys/kernel/random/boot_id)
guest sudo systemctl reboot || true
for _ in {1..90}; do
    boot=$(guest cat /proc/sys/kernel/random/boot_id 2>/dev/null || true)
    [ -n "$boot" ] && [ "$boot" != "$old_boot" ] && break
    sleep 3
done
test -n "$boot" && test "$boot" != "$old_boot"
guest bash public_guest.sh check
pin=$(guest 'openssl s_client -connect 127.0.0.1:443 -servername gemapi.dev </dev/null 2>/dev/null' |
    openssl x509 -pubkey -noout | openssl pkey -pubin -outform DER | openssl dgst -sha256 -binary | base64)
cd "$checkout"
GEMAPI_E2E_URL=https://gemapi.dev GEMAPI_TEST_TLS_PIN="$pin" GEMAPI_TEST_GUEST_PORT="$tls_port" \
    GEMAPI_TEST_DISTRIBUTION=1 node_modules/.bin/playwright test gemapi-distribution.spec.js --reporter=line
