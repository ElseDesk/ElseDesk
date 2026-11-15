# Backups

A backup is a copy of your encrypted folder. Without your password it is useless to anyone, so you can keep it anywhere — even a cloud drive you don't trust.

## 1. Make a backup

Press **Lock** in the panel first, so nothing is being written.

Then on the server:

```sh
sudo tar czf ~/elsedesk-backup.tar.gz -C /var/lib/elsedesk/data cipher
```

## 2. Download it to your computer

Run this **on your computer**:

```sh
scp -i ~/.ssh/your-key ubuntu@203.0.113.5:elsedesk-backup.tar.gz ~/Downloads/
```

Use `root@` if that is how you log in.

## 3. Put it on a new server

First **[install](install.md)** ElseDesk on the new server, using the **access password you had when you made the backup** — a backup opens only with the password it was made under (changing your password later does not carry over into copies you already made). Everything else can be new.

Upload the file, from your computer:

```sh
scp -i ~/.ssh/your-key ~/Downloads/elsedesk-backup.tar.gz ubuntu@NEW.IP:
```

Then on the new server:

```sh
cd /opt/elsedesk
sudo docker compose down
sudo rm -rf /var/lib/elsedesk/data/cipher
sudo tar xzf ~/elsedesk-backup.tar.gz -C /var/lib/elsedesk/data
sudo docker compose up -d
```

Use `down`, **not** `down -v` — the `-v` would also delete volumes the stack still needs, like the certificate storage.

Now sign in with your access password. Your files are back.

## See the files on your own computer

Handy for checking a backup is good. On Linux (`sudo apt install gocryptfs fuse3` first):

```sh
mkdir -p c v && tar xzf elsedesk-backup.tar.gz -C c
gocryptfs -ro c/cipher v      # asks for your access password
ls -R v                       # your files
```

Close it again with `fusermount3 -u v`.

On a Mac, the same thing works inside Docker, if you have Docker Desktop installed:

```sh
docker run --rm -it --device /dev/fuse --cap-add SYS_ADMIN -v "$PWD":/b debian:12-slim \
  bash -c 'apt-get update -qq && apt-get install -y -qq gocryptfs fuse3 && \
  mkdir -p /c /v && tar xzf /b/elsedesk-backup.tar.gz -C /c && \
  gocryptfs -ro /c/cipher /v && ls -R /v && bash'
```

> ⚠️ This puts your files, readable, on that computer. Only do it on a machine you trust.

## Good to know

- Your ElseDesk passwords are **not** in the backup. That is why step 3 starts with a normal install.
- The duress wipe destroys the server, **not** your backups. Keep them somewhere you control.
