# Remove ElseDesk

This deletes ElseDesk from the server — **including everything you kept on it**. There is no undo.

Want to keep your files? **[Make a backup](backup.md) first** and check you can open it.

If the desktop is running, press **Lock** in the panel — it closes the desktop and seals the data.

Then on the server:

```sh
cd /opt/elsedesk
sudo docker rm -f elsedesk-desktop
sudo docker compose down -v
sudo docker network rm elsedesk-egress
sudo docker volume rm elsedesk_state
sudo rm -rf /var/lib/elsedesk /opt/elsedesk
```

If a line answers "not found" or "no such", that's fine — that piece just wasn't there.

This removes the containers, the passwords, and the encrypted data.

## What stays behind

- The built Docker images. `sudo docker image prune -a` removes them — careful: it also removes any other unused images on the machine.
- Docker itself, if the installer added it.
- Small config files with the product's name in them: the watchdog file (if the installer wrote one), and the two update files (only if you turned on auto-updates). This removes all three:

```sh
sudo rm -f /etc/systemd/system.conf.d/elsedesk-watchdog.conf /etc/apt/apt.conf.d/20elsedesk-auto-upgrades /etc/apt/apt.conf.d/51elsedesk-no-reboot
```

A one-command removal that clears every trace is on the roadmap. And deleting the whole server at your provider always removes everything at once.
