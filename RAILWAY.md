# Deploy on Railway

1. Push this folder to a GitHub repo, then in Railway: New Project > Deploy from GitHub repo.
2. Add a Volume to the service with mount path `/data` (without it, every deploy erases accounts and uploads).
3. Variables:

       NODE_ENV=production
       TRUST_PROXY=1
       SESSION_SECRET=<long random text>
       DB_PATH=/data/mingleloop.db
       UPLOAD_DIR=/data/uploads
       TELEGRAM_BOT_TOKEN=<from @BotFather, optional>

4. Settings > Networking > Generate Domain.
5. Open the domain in Chrome on Android and tap "Install app" in the menu (or Chrome menu > Add to Home screen).
