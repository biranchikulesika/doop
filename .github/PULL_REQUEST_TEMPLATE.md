## Summary
Describe what this PR changes and why.

## Verification
- [ ] `cd app && npx tsc --noEmit`
- [ ] `cd app && npm run lint`
- [ ] `cd app && npm test -- --watchAll=false`
- [ ] `cd app && npx vite build`
- [ ] If `app/android/` changed: `cd app/android && ./gradlew compileReleaseKotlin`

## Checklist
- [ ] Targets `develop` (not `main`)
- [ ] No secrets, `.env`, or keystore files included
- [ ] All media/ML processing remains strictly on-device
