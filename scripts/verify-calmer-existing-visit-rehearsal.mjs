import { existingVisitRehearsalConfigIssues } from '../app/lib/existing-visit-rehearsal-profile.mjs';

const issues = existingVisitRehearsalConfigIssues(process.env);
if (issues.length) {
  console.error('Private visit rehearsal configuration failed: ' + issues.join(', '));
  process.exitCode = 1;
} else {
  console.log('Offline configuration check passed. No services contacted. Verify deployment protection, backup, and explicit hosted approval separately.');
}
