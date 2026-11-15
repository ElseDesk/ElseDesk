# 2. Connect to your server

To set ElseDesk up you type one command **on the server**. You reach the server with **SSH** — a way to open a text terminal on a remote machine. You only need this for setup; after that you use ElseDesk from your browser.

You need two things from your provider (from step 1):
- the server's **IP address** (like `203.0.113.5`), and
- either your **SSH key** (if you added one) or the **root password** they emailed you.

## Mac or Linux

Open the **Terminal** app and type (use your server's IP):

```sh
ssh root@203.0.113.5
```

The first time it asks "are you sure?" — type `yes`. If you're using a password, paste it when asked (you won't see the characters — that's normal). You're now "on" the server.

## Windows

Windows 10/11 has SSH built in. Open **PowerShell** and run the same command:

```powershell
ssh root@203.0.113.5
```

If that isn't available, install a free tool called **PuTTY** and connect to your IP on port 22 as user `root`.

## On a big cloud (AWS EC2, Google Cloud, Azure…)

These are different from the simple VPS above in two ways:

- You don't log in as `root`. Ubuntu images use the user **`ubuntu`** (some images use `ec2-user` or `admin`). The install command later uses `sudo` itself, so that's fine.
- You log in with the **key file** you got when you made the server (a `.pem` file), not a password.

So the command looks like this (use your key file and the server's public IP):

```sh
chmod 400 your-key.pem
ssh -i your-key.pem ubuntu@203.0.113.5
```

`chmod 400` locks the key file down — SSH refuses to use a key that others can read. Use the **public** IP (not a `10.x` / `172.x` private one).

## If `ssh` times out

Your server is probably fine — a new cloud server just starts closed to the internet. See **[closed ports](troubleshooting.md#closed-ports--the-most-common-problem)**.

## Not sure? Use your provider's own guide

Every provider has a short "How to connect via SSH" page for their panel — search for "**<your provider> connect via SSH**". It shows exactly where to find your IP and key or password. This is the most reliable way if anything above doesn't match what you see.

## You're in — what now

Your terminal prompt now shows the server (something like `root@ubuntu:~#`). Leave this window open and go to **[install](install.md)**.
