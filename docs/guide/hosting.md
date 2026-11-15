# 1. Choose and buy a server

ElseDesk runs on a **VPS** — a small Linux server you rent by the month. You don't need to know Linux; you just need to pick the right kind and copy one command onto it.

## What kind to buy

Almost any VPS works. The one to avoid is a **"container" VPS** — the plan says **OpenVZ**, **Virtuozzo** or **LXC**. A few cheap hosts sell these, and they can't run the encryption ElseDesk needs. Ordinary VPS plans (**KVM**) are fine, and most providers don't print the word because it's their default.

If you do pick a wrong one, the install stops in its first seconds with a clear message, before it sets anything up.

## Size

| Thing | Minimum | Comfortable |
|---|---|---|
| RAM | 2 GB | 4 GB |
| CPU | 1 core | 2 cores |
| Disk | 25 GB | 40 GB+ |
| OS image | **Ubuntu 22.04 or 24.04 LTS** | same |

More RAM = more apps open at once. More CPU = a smoother picture (the image of your desktop is drawn by the CPU; there's no graphics card). Disk is your storage. One quirk to know: apps inside the desktop believe the *whole* server's memory is theirs — on a 2 GB server, don't open everything at once.

## Where (this matters a lot)

Pick a region **close to you**. A remote desktop feels laggy over long distances, and in our own testing the *distance* mattered more than any other setting. If you're in Eastern Europe, a server in Germany or Finland usually feels good; if you're in the US, pick a US region; and so on. Pick the nearest one the provider offers.

## Who to buy from

Any provider that offers a **KVM VPS with Ubuntu LTS** works, and a server this size is usually a few dollars/euros a month. We deliberately don't recommend companies — we haven't verified any of them, and the right choice depends on where you are and how you pay.

To find one: search the web for "VPS hosting" plus your region and compare a few well-reviewed providers — or ask an AI assistant to shortlist them for you (say what matters: your region, Ubuntu 22.04 or 24.04, 2 GB RAM, your budget and payment method).

One thing worth checking while you compare: whether **always-on DDoS protection** is included for free — some providers offer it, and [safe use](safety.md) explains why it can matter.

## When you order

- Choose the **Ubuntu LTS** image (22.04 or 24.04).
- Planning to try the experimental **Selkies** engine? It currently shows a black screen on 24.04. Pick **26.04** (the version our weekly Selkies test runs on — the installer prints a "less-tested" note there; that's expected) or **22.04**. The default engine, Guacamole, works on all of them. See [install](install.md).
- If it offers to add an **SSH key**, add yours (nicer than a password). If not, the provider will email you a **root password** — that's fine too.
- After it's created, note the server's **IP address** — you'll need it next.

Next: **[connect to your server](connect.md)**.
