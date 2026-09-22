# Customer deletion dialog

The live v41 Delete trigger depended on the shared reason field in a different
section. With that field blank, the button was disabled without a nearby
explanation, so the deletion dialog could not be opened.

The trigger now opens for any non-deleted customer, including a permanently
suspended customer, without requiring another form to be filled first. The
dialog collects its own deletion reason and the exact `DELETE ACCOUNT` phrase.
Only the final submit button requires those values. Existing database and Auth
guards are unchanged.

The dialog stays open while the request is pending and on failure. Errors and
Auth synchronization warnings appear next to the form with the entered details
retained for retry. Already-deleted accounts have an explanation beside the
disabled trigger, including why the financial customer ID is retained.

Regression checks render the actual control component for active, permanently
suspended, and deleted accounts. The v41 component fails the enabled-trigger
checks; the repaired component passes. No real deletion is performed by these
checks. The production build and complete regression suite validate the saved
interface; browser interaction testing was not requested.

This is an interface-only patch. No database migration or Edge Function
deployment is needed. It is saved for publication on request.
