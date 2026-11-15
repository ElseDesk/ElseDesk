# 4. Web address & your own domain

ElseDesk is reached over **HTTPS** (the secure `https://` you know from banking sites). There are three ways to get an address, from easiest to fanciest.

The addresses on this page are your **base** address. With the secret entrance on (the default — see [install](install.md)), your login lives at that address **plus your secret word** (`https://…/<your-word>`), and the installer prints the full thing. Opening the bare base address just shows a blank page.

**All three need open ports.** Your server must allow **incoming 443** (the site) and, for A and B, **incoming 80** (how the free certificate is checked). Simple VPS hosts allow both already; on the big clouds you often have to open them ([how](troubleshooting.md#closed-ports--the-most-common-problem)).

## A. No domain — the easy default (nothing to buy)

If you do nothing, ElseDesk builds a web address **from your server's IP** using a free service called **sslip.io**, and gets a real HTTPS certificate automatically — no signup, no domain to buy.

For example, a server at `203.0.113.5` becomes:

```
https://203-0-113-5.sslip.io
```

That's your base address — the installer prints it with your secret word on the end. It just works. Good enough for most people.

### If your server's IP changes

The sslip.io address is built from your IP, so if the IP changes, the old address stops working. This happens on some clouds (e.g. **AWS EC2 gives a new IP after stop/start**) unless you reserve a fixed one.

- **Easiest fix:** give the server a **fixed/static IP**. Most providers offer one (AWS calls it an **Elastic IP**; others: "reserved"/"floating" IP) — attach it and the address never changes.
- **If the IP did change:** just **re-run the installer** and enter the new public IP at the address prompt. Your **data and passwords are kept** (they're tied to your password, not the IP) — enter the same access password. You get a new address for the new IP.
- **Or use your own domain** (below): point it at the server; if the IP ever changes you only update the DNS record, and the address you type stays the same.

## B. Your own domain (nicer, and yours)

If you own a domain (or buy one — a few dollars/year from any registrar), you can use it, e.g. `https://desk.example.com`.

1. In your domain registrar's DNS settings, add an **A record**:
   - **name/host**: the part you want (e.g. `desk`, or `@` for the bare domain)
   - **value**: your server's **IP address**
2. Wait a few minutes for DNS to update (sometimes up to an hour).
3. Install (or re-run the installer) with your domain set:

   ```sh
   curl -fsSL "https://github.com/ElseDesk/ElseDesk/releases/latest/download/elsedesk-install.sh" -o elsedesk-install.sh
   sudo DOMAIN=desk.example.com sh elsedesk-install.sh
   ```

ElseDesk then gets a free, trusted **Let's Encrypt** HTTPS certificate for your domain, automatically. Open it at `https://desk.example.com` (plus your secret entrance word, if the decoy is on).

## C. Self-signed — last resort

If you have no domain and sslip.io is blocked on your network, ElseDesk can make its own certificate. It works, but your browser will show a **"not secure" warning** you have to click past every time. Only use this if A and B aren't possible.

---

Whichever you pick, the login screen and everything after it are the same. Next: **[using it](using.md)**.
