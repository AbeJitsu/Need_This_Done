# One private CALMER walkthrough on iPhone

**Do not start on the live site.** This run is one fictional visit, on one protected preview, using the existing Supabase project. It takes no payment, sends no email, and does not open public bookings. The [release checklist](LAUNCH_CHECKLIST.md#calmer-private-visit-rehearsal-database-change-review) governs the backup, exact database changes and authorization. This guide does not authorize any of them.

## Before opening the preview

- **Go/no-go:** Before this one hosted run, verify a recoverable backup of the existing Supabase project, separate approval for the exact migrations, and a protected preview with the approved owner and fictional customer accounts. If any of these is missing, stop before writing to the database. Stripe and Resend sign-in or activation are not prerequisites for this no-charge, no-email walkthrough.

- Record the exact branch commit and the immutable, protected preview. Verify the approved database changes and preservation checks are complete. A green GitHub build is not a pass for this hosted run.
- Use separate browser sessions on the iPhone for Abe in **Operations** (`/admin/operations`) and the approved fictional customer in **My Appointments** (`/my-visits`). Sign in only via the supported preview flow. Don't share credentials or use another person's account.
- Before submitting, verify the public booking page cannot send a request, and a signed-out or unrelated approved test session sees no private rehearsal. Don't use a real address, card or customer.
- Stop at the first unexpected result. Don't skip ahead, reset the visit, or create a second fixture to see whether it works.

## Run it once

| Step | On the phone | Pass when |
| --- | --- | --- |
| 1. Save | Customer: **Submit fictional test request**. Reload. Abe: **Refresh test request** in Operations. | The customer still sees **Test request received**, and Abe sees “Organize one fictional shelf” with a 30-minute work estimate. An unrelated approved session still sees no receipt. |
| 2. Quote | Abe: **Review request**, choose an available daylight time at least 24 hours ahead (Eastern), enter 15 drive minutes and tap **Save test quote**. Customer: wait for the quote to appear, or tap **Check for a reply** to read it immediately. | The customer sees the time, $15 travel and $30 work. Neither screen says booked. |
| 3. Agree on time | Customer: **Decline** the first quote. Abe: **Check for a reply**, then offer an available replacement. Customer: refresh and **Book this time**. | The declined time did not book. Both sessions see one matching replacement time, still booked after reload. |
| 4. Agree on limits | Abe: **Save test limits** with 20 travel and 45 work minutes. Before the customer agrees, confirm **On my way** is unavailable. Customer: **Refresh visit status**, check the agreement and tap **Save test payment consent**. Abe: **Check for a reply**. | The agreement saves, but **On my way** stays locked. Customer taps **Mark test card ready (no charge)**. Abe checks for a reply and sees the timer. There is no card form or charge. |
| 5. Test the timer | Abe: **On my way**, **Arrived**, **With customer**, **Pause**, **Resume**, then **Check out**. Review the current total, then tap **Confirm test checkout** to stop the timer and save. Customer: after marking the test card ready, leave the visit open. It checks for departure about every 30 seconds, then checks about every 10 seconds while active. Use **Refresh visit status** if you want the latest status immediately. Leave enough active time to see elapsed time change, and check twice during pause. | Status moves in the same order on both screens. **On the way** shows an approximate arrival based on the saved drive estimate, with no live location. The customer sees the pause; unpaid pause time increases neither elapsed billable time nor the running test total. When active, the total shows travel and on-site amounts separately. Checkout shows separate travel and work and no payment collected. |
| 6. Finish | Customer: open **Optional tip (test only)** and choose **No tip**, **7%** (suggested), **15%**, or **25%**. Tap **Save test tip choice**. Choose a rating separately, then reload. | Tips are optional, based on work only, and never charged. Both saved choices persist and are visible privately to Abe. |

After step 6, tap **Choose a date and time** below the thank-you. Verify that the existing request form opens at **Preferred date** with **Preferred time** next to it. Don't submit a second request; opening this form must not create a reservation or charge.

For the 20-minute no-answer path, use the existing disposable evidence. Don't reset the completed hosted visit to test the alternate ending.

## Record the result

Record one result using the template below. Do not describe an approved setup, a disposable run, or a partial run as a hosted pass. Keep private URLs, booking IDs, contact details and credentials out of shared evidence.

```text
Protected walkthrough: NOT RUN / STOPPED / PASSED
Exact feature commit:
Date/time, device and browser:
Preflight: recoverable backup verified; reviewed migrations approved and verified; public intake, payments and email off.
Last step passed (number + expected result observed):
First step blocked (number + customer/owner + expected vs observed), or none:
Reload proof: request, approved time and final rating/tip choice persisted (yes / no / not reached).
Privacy proof: unrelated session saw no private visit (yes / no / not reached).
No-charge/no-send result: no live payments or customer emails; public booking still off.
```

Only mark **PASSED** when all six steps, reload checks, privacy checks, and disabled-provider checks pass. If blocked, report the first failure and keep the same fictional fixture for review. A pass does not enable real payments, email or public booking.

Optional operator check after the core run: **Preview customer email (no send)** reads the current saved step and shows the matching template. Open **See email layout** to inspect the actual React Email design; its button is inactive. Its link goes to My Appointments on the protected preview and works only in the approved fictional customer session. It does not issue a guest link, send email, or prove delivery. The alternate post-booking reschedule path is covered by [disposable branch checks](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47808777880): a proposed replacement shows **A new time is available for your visit** without releasing the original slot. After acceptance it shows **Your visit time changed**. Do not restart the completed hosted visit to exercise this alternate path. No-answer visits show no rating or tip prompt.

The [automatic branch run](https://github.com/AbeJitsu/Need_This_Done/actions/runs/47804159849) covered the rendered email preview and private visit history against disposable data, not this hosted walkthrough.

The guarded booking, accepted reschedule, departure, arrival, and completion or no-answer actions now save provider-disabled notice intents in the same visit update. These contain no recipient or link and are never delivered. A separate internal loopback-only adapter can hand an exact saved revision to the existing delivery ledger with a fake recipient and a signed-in appointment link. This hosted run does not call the adapter. Guest link issuance and real delivery are not enabled or proved.

A completed checkout privately records that no payment was collected and binds the handoff to the saved itemization. The separate no-answer ending does not create a payment handoff. Neither path produces a paid receipt.
