This project exposes some data related to the [OWL][1] project over a RESTful API.

## Requirements
* Node.js >= 20

## How to run
1. Copy file `example.env` to `.env` in this directory, and
   edit the settings as needed.
2. Install node.js modules:

        npm install

3. Enjoy!

        ./bin/www

**NOTE:** The method above is suitable for quickly testing the API locally. If
you want to run it in production, consider using a SysV init script. Here's [an
example](\_meta/init-scripts/owl-api).

## API documentation

The contract is [`docs/api.md`](../docs/api.md): every endpoint, sign-in (OpenID Connect, session cookie),
uploads and downloads of source files, and the configuration.

Tests: `npm test` (Vitest; in-memory database and a mock OpenID Connect provider on 127.0.0.1, no Mongo or
WordPress needed).

## Testing the API from the command line
Reads need no sign-in:

    curl http://localhost:3000/patches

Changes need a session (sign in with a browser through `/login?provider=...`) and the header
`X-Requested-With`.

[1]: http://hoxtonowl.com/ "Hoxton OpenWare Laboratory"
