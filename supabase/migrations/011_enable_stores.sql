-- Turns on every store the published extension lists, and 'web' for the popular and shopper-added ones.
-- Earlier migrations added all but the first four switched off, so new installs showed "Not available right now".
-- This runs once, so a store paused afterwards stays paused.
update cartfolio.store_flags set live_enabled = true where store = 'web' or store not like 'web:%';
