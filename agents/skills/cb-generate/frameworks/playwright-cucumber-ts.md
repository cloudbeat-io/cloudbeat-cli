# Playwright + Cucumber (TypeScript)

Output: **Gherkin + page objects + step definitions**, never a Playwright Test `.spec.ts` file. playwright-cli's
own skill describes a plan → generate → heal flow for Playwright Test (`npx playwright test --debug=cli`); that
runner is not used here.

## Detect

`package.json` has `@cucumber/cucumber` and `playwright` or `@playwright/test`; there is a `cucumber.js` /
`cucumber.cjs` / `cucumber.json` config and `.feature` files.

## New project

Start from CloudBeat's public template, which has this layout, the CloudBeat Cucumber kit and example scenarios:
`git clone https://github.com/cloudbeat-io/playwright-cucumber-ai-template.git` (or download it), `npm install`,
`npx playwright install chromium`. Then point `BASE_URL` (`support/config.ts`) at the application and replace the
example features, page objects and steps as the tests are generated. When the user can't use the template, set up
the layout below by hand: `npm i -D @cucumber/cucumber playwright typescript tsx`, a `cucumber.js` config, and a
World in `support/world.ts` that opens a browser and page per scenario.

## Layout

Use the project's layout. When it has none yet, the defaults (as in CloudBeat's Playwright + Cucumber
template) are:

| What | Where |
|---|---|
| Feature files | `features/<area>/<name>.feature` |
| Page objects | `pages/<PageName>Page.ts`; parts shared by several pages in `pages/components/<Name>Component.ts` |
| Step definitions | `steps/<area>.steps.ts` |
| Base URL and test data | `support/config.ts` (`baseUrl`, overridable by an environment variable) |
| World (browser and page per scenario) | `support/world.ts` |

## Gherkin

- Read every step definition file first. **Reuse a step whenever its text fits**; don't create near-duplicates.
- Turn literal values into Cucumber expression parameters (`{string}`, `{int}`, `{float}`).
- Every scenario needs at least one `Then` with a real assertion.
- Put the scenario in an existing feature file of the same area (it inherits its `Background:`); otherwise
  create a new one. Tag it consistently with its neighbours (`@smoke`, `@ui`, …).
- Data-driven: `Scenario Outline` + `Examples:` table, `<name>` placeholders in the steps.

## Xray link

Tag the scenario `@xray=<KEY>`. Other forms CloudBeat understands: `@xray:case=<KEY>` / `@xray:test=<KEY>` (the
same), `@TEST_<KEY>` (what Xray writes when it exports Cucumber features), `@xray:plan=<KEY>` on the `Feature:`
line to add the run to a Test Plan. Each `Examples:` row is reported to Xray as one iteration with the row's
values.

## Page objects

The defaults below are for a project without its own page object style; when it has one (e.g. several classes in
one file), follow it for what you add.

```ts
import { Locator, Page } from 'playwright';
import { baseUrl } from '../support/config';
import { InventoryPage } from './InventoryPage';

/** Login page: "Login" form with username and password fields. */
export class LoginPage {
    static readonly url = `${baseUrl}/`;

    /** "Username" text field, first field of the login form. */
    readonly usernameInput: Locator;
    /** "Password" text field, below Username. */
    readonly passwordInput: Locator;
    /** Green "Login" button at the bottom of the form. */
    readonly loginButton: Locator;

    constructor(private readonly page: Page) {
        this.usernameInput = page.getByRole('textbox', { name: 'Username' });
        this.passwordInput = page.getByRole('textbox', { name: 'Password' });
        this.loginButton = page.getByRole('button', { name: 'Login' });
    }

    /** Navigates to the login page. */
    async open() {
        await this.page.goto(LoginPage.url);
    }

    /** Fills the credentials and clicks Login; valid ones navigate to the "Products" page. */
    async login(username: string, password: string): Promise<InventoryPage> {
        await this.usernameInput.fill(username);
        await this.passwordInput.fill(password);
        await this.loginButton.click();
        return new InventoryPage(this.page);
    }
}
```

- Locators are `readonly Locator` fields set in the constructor, or methods when they take a parameter
  (`addToCartButton(name: string)`).
- Public methods are business-level actions (`login`, `addToCart`) or reads returning plain values
  (`getTotal(): Promise<number>`). A method that navigates to another page returns that page's object.
- The constructor takes the Playwright `Page`; never launch a browser or create a page there.
- No `expect` in page objects.

## Step definitions

Thin glue: create the page object from the World's page, call its methods, assert. **No raw locators**
(`this.page.locator(...)`, `this.page.getByRole(...)`) in steps.

```ts
import { Given, Then } from '@cucumber/cucumber';
import { expect } from 'playwright/test';
import { CbWorld } from '../support/world';
import { InventoryPage } from '../pages/InventoryPage';

Given('I add {string} to the cart', async function (this: CbWorld, product: string) {
    await new InventoryPage(this.page).addToCart(product);
});

Then('the catalog shows {int} products', async function (this: CbWorld, count: number) {
    await expect(new InventoryPage(this.page).productCards).toHaveCount(count);
});
```

- Use the project's World type and its page (never create a browser or page in a step). To pass a value
  between steps, store it on the World.
- `expect` from `playwright/test` (or `@playwright/test`, whichever the project uses).
- No `waitForTimeout`, no `networkidle`.
- If you touch an existing step that still uses raw locators, move them into the page object. When a new step
  repeats what an existing one does, move the shared part into a page object method both call, and run the
  existing scenarios that use the changed step.

## Verify

```bash
npx tsc --noEmit                                   # type-checks steps and page objects
grep -nE "this\.page\.(locator|getBy)" steps/      # must print nothing for the steps you wrote
npx cucumber-js features/<area>/<file>.feature --name "^<scenario name>$"
```

`--name` is a regular expression matched anywhere in the name: anchor it with `^…$` and escape regex characters
(`(`, `)`, `?`, `.`, `+`, `*`, `[`) in the name, or a longer name containing it runs too.

Use the project's own scripts when it has them (e.g. `npm test -- --name "<scenario>"`). Check
`support/world.ts` for how to run headed or headless.

## Run on CloudBeat

The CloudBeat Cucumber kit (`@cloudbeat/cucumber`) reports results; the setup wizard installs it. The
scenario becomes a CloudBeat test case once the project's code is synced.
