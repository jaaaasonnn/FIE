# Beta demo homes (preview project only)

`scripts/preview-seed.mjs` puts 40 demo homes on the beta (beta.fiegh.com), which uses the **fiegh-preview** Supabase project. `scripts/preview-unseed.mjs` takes them away again. Neither script will run against any other project, and neither sends any email or SMS.

What the seed adds:
- 4 hosts (one each in Accra, Kumasi, Takoradi and Tamale) and 3 guests. Each account's email is your Gmail with a `+seed-` tag, for example `jasondanquah40+seed-host-accra@gmail.com`, so anything sent to them reaches your inbox. All seven accounts share one password, which you type when the script asks.
- 40 homes: Accra 12, Kumasi 10, Takoradi 10, Tamale 8. Every title ends with "(Demo home)". Each home has one plain photo showing its city and home type.
- 8 homes listed on 1 Dec 2026. They fill "New on FieGH" until 31 Dec 2026.
- 8 homes with "Address and photos checked", recorded as checked by the admin account that already exists.
- 8 top-rated homes. Each has 3 past stays from November and 3 reviews.

Every row it writes has an id starting with `seed_pv_`, and every photo sits under a `seed_pv_` folder.

## 1. Check the project ref

1. Open https://supabase.com/dashboard and choose the project **fiegh-preview**. Do not use the live project.
2. Go to **Project Settings → General**. The **Project ID** is the ref: 20 lowercase letters, expected `veoqfagikjasysmqiwfd`. It is also the part of the page address after `/project/`.
3. In that project, go to **Storage** and check that a public bucket called `listing-photos` exists.
4. Check that the project has exactly one admin account. If it has more than one, add `--admin-email <the admin's email>` to the seed command.

## 2. Put the preview settings in your shell

Make a file **outside the repository**, for example `~/fiegh-preview.env`. Copy each value from the **fiegh-preview** project. Never use the repository's `.env`, which points at the live database.

```sh
DATABASE_URL='postgresql://postgres.veoqfagikjasysmqiwfd:<password>@<pooler host>:6543/postgres?pgbouncer=true&connection_limit=1'
DIRECT_URL='postgresql://postgres:<password>@db.veoqfagikjasysmqiwfd.supabase.co:5432/postgres'
SUPABASE_URL='https://veoqfagikjasysmqiwfd.supabase.co'
SUPABASE_SERVICE_ROLE_KEY='<service_role key>'
NEXTAUTH_URL='https://beta.fiegh.com'
```

Where to find each value: `DATABASE_URL` is **Connect → Transaction pooler** (port 6543). `DIRECT_URL` is optional; if you include it, it must be for the same project. `SUPABASE_URL` and the `service_role` key are under **Project Settings → API**.

Then, in a new terminal:

```sh
chmod 600 ~/fiegh-preview.env
cd ~/Developer/fiegh
set -a; source ~/fiegh-preview.env; set +a
```

When you have finished, close that terminal window so the settings do not stay loaded.

## 3. Add the demo homes

First do a dry run. It checks every guard, prints what it would add, and reads and writes nothing:

```sh
node scripts/preview-seed.mjs --ref veoqfagikjasysmqiwfd --email-base jasondanquah40@gmail.com --i-mean-fiegh-preview --dry-run
```

Then the real run:

```sh
node scripts/preview-seed.mjs --ref veoqfagikjasysmqiwfd --email-base jasondanquah40@gmail.com --i-mean-fiegh-preview
```

It asks twice for the seed accounts' password (at least 8 characters, not shown as you type). The password is not saved anywhere, so keep it in your password manager. You can set `SEED_PASSWORD` in the shell instead of typing it.

The run uploads the 40 photos, then writes all the rows in one transaction, so the database gets either everything or nothing. The beta's home page shows the new homes within a minute.

If the seed refuses, it prints one sentence saying why and writes nothing. That sentence never contains an address, key, password or project ref. If it reports that seed rows are already there, run the removal first.

## 4. Remove the demo homes

The same shell settings are needed. Dry run first:

```sh
node scripts/preview-unseed.mjs --ref veoqfagikjasysmqiwfd --i-mean-fiegh-preview --dry-run
node scripts/preview-unseed.mjs --ref veoqfagikjasysmqiwfd --i-mean-fiegh-preview
```

It deletes, in one transaction: reviews, listing checks, past stays, homes, then accounts. Signed-in sessions go with the accounts. After that it deletes the 40 photos. It only deletes ids that start with `seed_pv_`. The one exception is a tester's wishlist entry for a demo home, which the database removes along with the home. The dry run counts these.

### If the removal refuses

It stops **before deleting anything** if a row that is not part of the seed points at the seed. For example:
- a tester's booking on a demo home
- a message to a demo host
- a payout or dispute on a demo stay
- a home listed while signed in as a demo host

It prints how many of each it found. Deal with those rows first: cancel and delete the test bookings, delete the conversations. Then run it again.

## Things to know

- **Payouts:** the 24 past stays are marked paid but have no payment behind them. Keep `PAYOUTS_ENABLED` off on the beta, or set `PAYOUTS_NOT_BEFORE` after 2026-11-01, so they can never be paid out. The demo hosts have no ID approved, so they would wait anyway.
- **Admin revenue** on the beta includes the demo stays' prices.
- **Ratings:** each top-rated home shows **4.67** from 5, 5 and 4 stars. The average of three whole-star ratings can never be exactly 4.8, and the app works the average out from the reviews themselves. To change it, edit `RATINGS` in `scripts/preview-seed.mjs`.
- **Email:** if messaging is on for the beta, emails meant for the demo hosts and guests (for example, a tester's booking request) arrive in your Gmail.
- **Tests:** these need no database: `npx vitest run -c scripts/preview-seed.vitest.mts`. Removal proofs 444 to 472 are run with `PROOFS_LIST=scripts/preview-seed.proofs.json PROOFS_OUT=e2e/.reports/seed-proofs PROOFS_TEST_CMD='sh scripts/preview-seed.proof-test.sh' node e2e/scripts/removal-proofs.mjs`.
