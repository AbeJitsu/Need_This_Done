import { pathToFileURL } from 'node:url';

import { requestOnlyStagingConfigIssues } from '../app/lib/request-only-staging-profile.mjs';

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const issues = requestOnlyStagingConfigIssues(process.env);
  if (issues.length) {
    console.error('Request-only staging configuration failed: ' + issues.join(', '));
    process.exitCode = 1;
  } else {
    console.log('Request-only staging configuration passed. No services were contacted. Preview access, project identity and any write still require separate verification and approval.');
  }
}
