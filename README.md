# Local Bingo

A small, dependency-free text Bingo game and control panel. Requires Node.js 22 or newer.

```sh
npm start
# Game: http://localhost:8090
# Control panel: http://localhost:8090/admin
npm test
```

Optional browser checks use Playwright as a development dependency:

```sh
npm install
npx playwright install webkit
npm run test:browser
```

These checks use isolated temporary server data and browser profiles, including a full browser restart. Layout screenshots are written to `test-results/`.

The initial set contains 60 fictional, silly predictions for The Game Awards 2026.

## Playing and managing sets

Each browser gets 24 random, distinct phrases and an always-marked Free center. Tap a square to toggle it. Rows, columns, and diagonals count as Bingo. “New board” replaces only that browser’s board after confirmation.

The browser stores its layout and marks in localStorage. They survive refreshes and browser restarts on the same origin. Private browsing and clearing website data can remove them. Tabs on the same origin share a board and synchronize marks. Use the same hostname and port to keep playing the same board.

The control panel creates, edits, activates, and deletes named sets. Each needs 24–500 unique phrases (1–160 characters each). Only one set is active. Switching sets or changing the active set resets boards; inactive edits preserve games. Switching away and back also resets browsers that were closed during the switch. Saving unchanged content does not reset anything.

Open games check for changes every five seconds and when returning to the tab. While disconnected, an already-open game can keep its cached board; it checks the active set again when reconnected. The app does not cache page assets for offline reopening.

The control panel is available to anyone who can reach the app on the local network. No accounts or external services are used. Sets are saved atomically to `data/sets.json`, or `$DATA_DIR/sets.json`; keep a backup of this file. Browser boards are separate from server data.

## vault-mini deployment

- Game: <http://bingo.vault-mini.local/>
- Control panel: <http://bingo.vault-mini.local/admin>
- App: `/home/acrylicm/LocalBingo`
- Data: `/home/acrylicm/.local/share/local-bingo/sets.json`
- User service: `~/.config/systemd/user/local-bingo.service`
- Hostname service: `~/.config/systemd/user/local-bingo-hostname.service`
- Nginx site: `/etc/nginx/sites-available/local-bingo`

`deploy/local-bingo.service` runs the installed Node binary, restarts on failure, and starts at boot with user lingering enabled. Nginx routes the dedicated hostname to port 8090; the existing dashboard remains at `http://vault-mini.local/`. The original `http://vault-mini.local:8090/` URL also remains available.

Browser storage is separate for each hostname and port. The first visit to the friendly hostname starts a new board; any board saved at the original address remains there. Both addresses use the same server sets and active-set version.

Install or update from this directory (the data directory is outside the copied files):

```sh
ssh acrylicm@vault-mini.local 'mkdir -p ~/LocalBingo ~/.config/systemd/user'
rsync -av --exclude data --exclude node_modules --exclude .git --exclude test-results ./ acrylicm@vault-mini.local:LocalBingo/
ssh acrylicm@vault-mini.local 'cd ~/LocalBingo && npm test'
ssh acrylicm@vault-mini.local 'cp ~/LocalBingo/deploy/local-bingo.service ~/.config/systemd/user/local-bingo.service && loginctl enable-linger acrylicm && systemctl --user daemon-reload && systemctl --user enable local-bingo && systemctl --user restart local-bingo'
```

Service operations:

```sh
ssh acrylicm@vault-mini.local 'systemctl --user status local-bingo --no-pager'
ssh acrylicm@vault-mini.local 'journalctl --user -u local-bingo -n 50 --no-pager'
```

### Friendly hostname setup

Avahi publishes `bingo.vault-mini.local` as an mDNS CNAME pointing to its own hostname (`vault-mini.local`). The alias follows the server's advertised addresses without hardcoding its DHCP address. Devices need mDNS support and access to the same local network. The publisher uses the existing Ubuntu `python3-dbus` and `python3-gi` packages. Its user service starts at boot and reconnects if Avahi restarts.

After copying the project, enable the hostname publisher:

```sh
ssh acrylicm@vault-mini.local 'cp ~/LocalBingo/deploy/local-bingo-hostname.service ~/.config/systemd/user/ && systemctl --user daemon-reload && systemctl --user enable --now local-bingo-hostname'
```

Validate the staged Nginx site, then install it with sudo (the second command prompts for vault-mini's password):

```sh
ssh acrylicm@vault-mini.local 'sh ~/LocalBingo/deploy/check-nginx.sh'
ssh -t acrylicm@vault-mini.local 'sudo sh ~/LocalBingo/deploy/install-nginx.sh'
```

The installer adds only the dedicated `local-bingo` site, validates the complete Nginx configuration before reloading, and restores the previous files on failure. Configuration backups live in `/var/tmp/local-bingo-nginx.*`. Routine app updates do not need a privileged Nginx reload unless the proxy configuration changes.

```sh
curl --fail http://bingo.vault-mini.local/health
ssh acrylicm@vault-mini.local 'journalctl --user -u local-bingo-hostname -n 30 --no-pager'
```

## License

[MIT](LICENSE) © 2026 AcrylicMadness.
