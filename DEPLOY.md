# NEXO EARN — Deploy (use Google Cloud Shell from your Android browser)

1. Firebase Console: upgrade project to **Blaze** (needed for Cloud Functions; set a budget alert at e.g. $1).
2. Console.cloud.google.com > Activate Cloud Shell. Upload and unzip this project, `cd nexo-earn`.
3. `npm i -g firebase-tools && firebase login --no-localhost && firebase use YOUR_PROJECT_ID`
4. `cd functions && npm i && cd ..`
5. Paste your web config into `public/js/firebase-config.js`.
6. `firebase deploy`   (deploys rules, functions, hosting)
7. First admin: register on the site, then `npm i firebase-admin && node scripts/set-admin.js EMAIL PROJECT_ID`, log out/in at `/admin-login.html`.
8. Admin > Settings: save once to create `platformSettings/main`.

## Test checklist
- Register + verify email; try editing balance from console (must fail).
- Admin: create + publish campaign; user submits URL twice (2nd must fail); approve -> wallet +reward once; approve again must fail.
- User B registers with `?ref=CODE` of a Blue Tick user; after 24h + verified email, admin approves -> NPR 50 once.
- Membership request -> admin activates -> Blue Tick + expiry; suspend removes it.
- Withdrawal: below 50 / above 2000 / above balance rejected; 2nd open request rejected; reject restores funds; "paid" requires a reference.
- Non-admin calling any admin function gets permission-denied.
