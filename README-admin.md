# CRIME Panel — admin server

The panel uses a small Node.js server for shared application storage and protected admin deletion. It has no third-party packages.

## Start it on this PC

1. Open PowerShell in this folder.
2. Run `.\start-admin.ps1`.
3. Enter an admin password with at least 12 characters when prompted.
4. Open `http://127.0.0.1:4173` in a browser.
5. Select the small **Вхід** icon and sign in with username `Alvaro` and the password you entered at startup.

The server saves applications in `data/events.json`. Keep the PowerShell window open while using the site. Press Ctrl+C in that window to stop the server.

The first admin sign-in imports saved applications from this browser into the server. Admin deletion is available only after sign-in. Other visitors can submit applications but cannot delete them. In the **Налаштування** menu, the signed-in admin can edit shared faction and weapon lists. In **Лідери організацій**, the admin can enter a nickname, Static ID, leadership term date, term, and Discord for each organization, then save the list. In **Список адміністрації CRIME**, the admin can edit the chief curator and three curator profiles. The chief curator has no faction assignment; each curator can be assigned multiple factions. These settings are saved alongside applications in the server data directory. Status changes to rollback requests create in-panel notifications for the browser that submitted each request. Notifications and leader information are stored in the server data directory.

This setup listens on localhost, so it works on this PC. Sharing admin access over the internet needs a hosted server and HTTPS; do not expose the local server directly to the internet.

The **Інформація від куратора** page is public to read. Chief and curator accounts can publish announcements, add recovered territory records, and remove those entries. These records are stored in `curator-info.json` under the configured server data directory.

## Leader accounts and money reports

Add leader logins in the `CRIME_ADMIN_USERS` environment variable as objects with a unique `username`, a unique password of at least 12 characters, `role` set to `leader`, and `faction` set to one of `The Families`, `The Ballas Gang`, `Northside Vagos`, `Marabunta Grande`, or `The Bloods Gang`. Example shape:

```json
[
  {"username":"ChiefName","password":"use-a-unique-password-12-chars-min","role":"chief"},
  {"username":"Katrin","password":"choose-a-different-unique-password","role":"headadmin"},
  {"username":"FamiliesLeader","password":"use-another-unique-password","role":"leader","faction":"The Families"}
]
```

When `CRIME_ADMIN_USERS` is set, it replaces the single-account `CRIME_ADMIN_USER` and `CRIME_ADMIN_PASSWORD` login, so keep the chief and curator accounts in the same JSON array. A leader can edit only event applications for their assigned faction. The server checks the faction before saving. A leader can submit treasury withdrawal records with nickname, Static ID, amount, reason, and date, and sees records only for their assigned faction. The chief curator can review all factions’ withdrawals. Records are stored in `/data/funds-reports.json` when `CRIME_DATA_DIR=/data` and the Railway volume is mounted there.

## Publish on Railway

The project includes `package.json` and `railway.json` for a Railway deploy.

1. Put the contents of this `outputs` folder in a private GitHub repository. Do not upload `data/` or a `.env` file.
2. In Railway, create a project from that GitHub repository.
3. Add a volume to the service and mount it at `/data`.
4. Add these service variables in Railway:
   - `CRIME_ADMIN_USER` = `Alvaro`
   - `CRIME_ADMIN_PASSWORD` = your unique password (at least 12 characters)
   - Optional: `CRIME_ADMIN_USERS` = a JSON array of accounts with `username`, unique `password` (at least 12 characters), and `role` (`chief`, `headadmin`, `curator`, or `leader`). The `headadmin` role has the same full permissions as the chief curator and displays as **Головний адміністратор Katrin**. Leader accounts also need `faction`, for example `"faction":"The Families"`. If set, this variable replaces the single `CRIME_ADMIN_USER` / `CRIME_ADMIN_PASSWORD` login, so include the chief and curators in the same array. The chief and headadmin can manage settings, leaders, the admin roster, delete requests, mark territory transfers, and review withdrawals from all factions. Curators can review rollback requests and use the faction filters to view treasury withdrawals from one or all factions. Leaders can submit and see treasury withdrawal records for their assigned faction only.
   - `CRIME_DATA_DIR` = `/data`
5. Generate a public domain for the service. Railway supplies HTTPS for the generated domain.

Railway's free plan includes limited monthly usage and a small persistent volume; idle apps may sleep. Its Hobby plan is currently listed at $5/month, with resource usage billed against the subscription. See [Railway pricing](https://docs.railway.com/pricing) and [volume limits](https://docs.railway.com/volumes/reference).








### Тижневі завдання лідерів

ГК, головний адміністратор і куратори можуть відкрити фракцію в меню «Лідерський розділ» → «Тижневі завдання», обрати або ввести завдання, вказати бали, початок тижня та дедлайн. Лідер бачить тільки завдання своєї фракції, додає звіт чи посилання за бажанням і позначає завдання виконаним. Після цього запис із автором, часом і звітом зберігається для адміністрації, а бали один раз автоматично додаються до балів організації. Адміністрація може встановлювати загальну кількість балів у картці фракції на сторінці «Лідери організацій». Дані завдань зберігаються в `leader-tasks.json` у каталозі `CRIME_DATA_DIR`; на Railway підключи постійний volume до `/data` та встанови `CRIME_DATA_DIR=/data`.

Для завдань, що ще очікують виконання, редагування та видалення доступне ГК, головному адміністратору й кураторам. Виконане завдання може редагувати або видаляти лише ГК чи головний адміністратор; при зміні його балів різниця автоматично коригує рахунок фракції, а при видаленні нараховані за нього бали знімаються.

### Статистика

Пункт «Статистика сайту» доступний лише ГК, головному адміністратору та кураторам. Сервер рахує перегляди, унікальні браузери, успішні входи за ролями та акаунтами, а також кількість заявок за типами. Анонімний cookie використовується для приблизного підрахунку унікальних відвідувачів; IP-адреси не зберігаються. Лічильники починають збиратися після оновлення версії сайту та зберігаються у `analytics.json` всередині `CRIME_DATA_DIR`.
