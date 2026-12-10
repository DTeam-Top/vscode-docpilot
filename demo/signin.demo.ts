/**
 * One-time setup for the AI scenes: opens VS Code with the demo profile so you can sign in to
 * GitHub Copilot by hand. The sign-in is kept in .vscode-test/demo-user-data for later recordings.
 *
 *   npm run demo:signin
 */
import { test } from '@playwright/test';
import { isCopilotSignedIn, launchDemoVSCode } from './profile';

test.setTimeout(15 * 60 * 1000);

test('sign in to Copilot for the demo profile', async () => {
  const { app, page } = await launchDemoVSCode();
  try {
    if (await isCopilotSignedIn(page)) {
      console.log('Already signed in to Copilot: nothing to do.');
      return;
    }
    console.log('Sign in with the "Sign In" button in the VS Code title bar (waiting up to 15 minutes)...');
    while (!(await isCopilotSignedIn(page))) {
      await page.waitForTimeout(2000);
    }
    console.log('Signed in. You can now run: npm run demo:video');
    await page.waitForTimeout(3000);
  } finally {
    await app.close();
  }
});
