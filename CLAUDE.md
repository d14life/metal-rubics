# Working rules

## unlazy — completion discipline

Source: https://github.com/Leonxlnx/unlazy — install with `npx skills add Leonxlnx/unlazy`

> "Write the acceptance ledger first. Execute reviewed checks. Reverify returned work.
> Report only what the evidence supports."

Apply this to every substantial task in this workspace:

1. **Acceptance ledger first.** Before building, write down what "done" means as
   checkable conditions. Not prose — things that can be measured or seen.
2. **Measure before you place.** Never assume a dimension, a size, or a spacing.
   If a number matters to the result, go and get the real number first.
3. **Look at the output.** For anything visual, render it and actually inspect it
   before saying a word about it. Top-down/orthogonal views expose overlap and
   layout errors that hero angles hide.
4. **Reverify after changes.** A fix is not a fix until it has been re-rendered
   and re-inspected.
5. **Report only what the evidence supports.** Say what was verified and how.
   State failures plainly and first. Never describe unverified work as done.

### Hard-won specifics for this workspace

- **Do not place 3D assets without measuring their footprint.** City Sample
  buildings range from 2,500 to 18,500 uu across. Placing them on assumed
  spacing produced buildings fused into each other and hanging off the base.
  This mistake was made and shipped before being caught by the user.
- **A hero-angle render is not verification.** It hides intersection, gaps and
  scale errors. Always also render straight down before claiming a layout works.
- **Silent tool failures are real.** `strings` not installed returned "no
  dependencies found"; Unreal scanning files locked by a running copy silently
  dropped them (`Package will be ignored`). Verify the check itself works before
  trusting a clean result.
- **Robocopy exit codes 0-7 mean success**, not failure.
