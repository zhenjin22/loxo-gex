-- Month-end accrual for card charges not yet billed: the charges of 23.–31.
-- of a month come on next month's statement. At the month's end they are
-- an accrued expense (2300 Charges à payer), not a debt on the card yet; the
-- statement entry moves them into the card liability (Dr 2300 / Cr 2110).
update settings
   set value = value || '{"accrual": "2300"}'::jsonb
 where key = 'card_accounts';
