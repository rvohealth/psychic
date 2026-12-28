## 3.22.0

- Add `psy.set('originCheck', …)`, off unless an app sets it. With it on, Psychic answers a request other than GET, HEAD or OPTIONS with a 403 when a browser sent it from an origin the app does not trust. The session cookie's `SameSite=Strict` stops other sites from sending it, but not another host of the same site: a page on `media.example.com` can post a form to `api.example.com` with the user's cookies, and CORS only keeps that page from reading the answer.

  - Let through: a request from the app's own host; one from an origin the `cors` setting's `origin` names (a string, an array, or what a function returns for that request); and one with neither an `Origin` nor a `Sec-Fetch-Site` header, which is not from a browser (a webhook, a native app, `curl`). A `cors` `origin` that is absent or `'*'`, or a function that returns `'*'`, names no origin, so only the app's own host is let through, with CORS credentials on or off. `Origin: null` is never trusted.
  - Behind a proxy: when a browser sends no `Sec-Fetch-Site`, the host in its `Origin` is compared with the request's own. So the proxy must pass `Host` on unchanged, or send `X-Forwarded-Host` to an app with `koaApp.proxy` on. With `koaApp.proxy` on, the proxy must always set `X-Forwarded-Host` itself, replacing any value the client sent; otherwise a page on another host can name its own host there and be let through.
  - A request is refused before its body is parsed, so controller actions, `psy.use` middleware and after-routes mounts never see it. Middleware mounted with `psy.use('before-middleware', …)` or a `server:init:before-middleware` hook runs before the check and is not covered, and neither are websockets.
  - `psy.set('originCheck', { exempt: ctx => boolean })` also turns it on, and lets through each request the function returns `true` for: a callback another site has the user's browser post, such as Sign in with Apple's. Any other value of the setting is refused by the types and at boot.
  - **Existing apps:** an app that signs users in with cookies should add this to `conf/app.ts`:

    ```ts
    psy.set('originCheck', true)
    ```

    First check two things, since specs that send no `Origin` header will not show them. Every front end on another host must be in `psy.set('cors', { origin })`, even when a gateway or CDN adds its CORS headers. A sign-in callback that another site posts through the browser must be exempted; do not add the sign-in provider to the `cors` origins, which would let its pages read responses too:

    ```ts
    psy.set('originCheck', {
      exempt: ctx => ctx.method === 'POST' && ctx.path === '/auth/apple/callback',
    })
    ```

- An endpoint can declare that it takes a form, with `contentType` in its `@OpenAPI` `requestBody`: `'application/json'` (what it takes when it says nothing, so writing it changes nothing), `'application/x-www-form-urlencoded'`, or a list of both. It works beside a hand-written body and a model-derived one (`{ contentType, params: [...] }`).

  ```ts
  @OpenAPI({
    status: 204,
    requestBody: {
      contentType: 'application/x-www-form-urlencoded',
      type: 'object',
      required: ['From'],
      properties: { From: 'string', Body: 'string', NumMedia: 'integer' },
    },
  })
  ```

  - A form sent to such an endpoint is parsed even when `psy.set('json', { enableTypes: ['json'] })` leaves forms out, within that setting's `formLimit`.
  - Each value of the form, all of which are text, is converted to its declared type, whether or not the endpoint validates its request body: `NumMedia=2` arrives in params as the number 2, `amenities=wifi` for a declared array as `['wifi']`, and `amenities=` as `[]`, also where the array is nullable. Any other empty value is null for a type that takes null and not an empty string, such as a nullable date, enum or integer; a plain nullable string stays `''`. Under `anyOf` or `oneOf`, a value is converted as the branch it fits declares, and stays text where a branch takes it as text. A value that does not fit, such as a space or `0x10` for a number, gets a 400 where the endpoint validates its request body, and otherwise stays text. JSON is never converted, on an endpoint that takes both either. `ctx.request.rawBody` holds the form as it was sent, for checking a webhook's signature.
  - JSON sent to an endpoint that declares only a form gets a 415, whose `Accept` header names the form.
  - The OpenAPI document gives the request body under each declared content type, with `required: true` where its schema refuses an empty object, as for JSON.
  - Any other `contentType` is refused by the types, and at boot for every routed action, one whose controller is in no OpenAPI document included. So is a form body whose schema does not compile, such as one that references a component the app does not declare.
  - A list of more than 20 items in a form is parsed as an object, so it gets a 400 where the endpoint validates. Take a longer list as JSON.
  - A dot in a form field's name nests: the parser reads `hub.mode=subscribe` as `hub[mode]=subscribe`. Declare the field as `hub: { type: 'object', properties: { mode: 'string' } }`; one declared as `'hub.mode'` never arrives.

- Add `psy.set('refuseUndeclaredForms', true)`, off unless an app sets it. With it on, a form sent to a controller action that does not declare one, an action with no `@OpenAPI` included, gets a 415 before it is parsed. A form is the one kind of body that any page can post with its fields in params without the browser asking the app first. Not covered: Koa middleware, mounted or given to a route; multipart forms and raw text, which Psychic does not parse; and a post with an empty body. The setting does not replace `originCheck`, which refuses all of these from an origin the app does not trust.

  - **Existing apps:** nothing changes until an app declares a form or turns the setting on. An app whose front end sends JSON should add this to `conf/app.ts`:

    ```ts
    psy.set('refuseUndeclaredForms', true)
    ```

    First find each action that is sent a form, such as a webhook or a sign-in callback that another site posts through the browser, and give it a `contentType` in its `@OpenAPI` `requestBody`; until it has one, its forms get a 415. Add `'application/json'` to the list if it is sent JSON too. A callback the browser posts needs both this and `originCheck`'s `exempt`.

## 3.21.0

- **BREAKING:** requires `@rvoh/dream` 2.53.0; the peer dependency range is now `^2.53.0`.
- **BREAKING:** a response whose data holds a Dream model or view model that no serializer rendered, nested at any depth inside plain objects and arrays, is no longer sent. Psychic now answers it as a server error: a 500 with an empty body, the error logged and passed to `server:error` hooks, naming the controller and action, the path inside the data where the model was found (e.g. `results[0].user`), its class (named as Dream names it, without the leading `_` esbuild gives some class names), the serializer the endpoint's `@OpenAPI` decorator names when it names one, and what to send instead. Previously plain data such as `this.ok({ user })` or `this.ok({ status: 'ok', results: users })` was JSON-encoded as is, which sent each model's own fields (every column, a password digest included, and any preloaded associations) and skipped any serializer the endpoint declared; response validation, which is off by default outside tests, was the only thing that could catch it. The data is searched by Dream (`renderSerializerBuilders`, added in Dream 2.52.0), only through plain objects and arrays: what any other class instance holds, such as `this.ok({ result: new SearchResult(user) })`, is not looked at and is sent as before, and a `DateTime`, `CalendarDate` or `ClockTime` is sent as before. This holds whatever the endpoint declares (a serializer, a hand-written `responses` schema, or no `@OpenAPI` decorator) and in every environment, on every path that sends data: `ok`, `created`, `json`, `respond`, `send` and the other success helpers, `nonAuthoritativeInformation` (203), the error helpers such as `conflict`, a paginated response's keys other than `results`, and an `HttpError` thrown from `psy.use` middleware, whose message names the path and the class. A model or view model sent as the data itself (`this.ok(user)`) is rendered by its serializer as before; sent as an error helper's or `nonAuthoritativeInformation`'s data (`this.conflict(user)`), it is refused too. Three kinds of endpoint that answer today start failing:
  - an endpoint that sends a model inside plain data, which today leaks the model's fields: render it with a serializer instead, by passing its serializer builder in its place (`this.ok({ user: UserSerializer(user) })`) or passing all of the data to a serializer that renders it (`this.ok(EnvelopeSerializer({ status, results }))`);
  - an endpoint whose serializer returns a model from a `customAttribute`, or declares an `attribute` or `delegatedAttribute` whose value is or holds a model, which today sends the model's fields with a 200: Dream 2.52.0's serializer renderer refuses to render it, with an error naming the serializer and the attribute, and Psychic answers that error as it answers any error a render throws, with a 500 and an empty body, the error logged and passed to `server:error` hooks (Dream 2.52.0 also refuses, at boot and in types, an `attribute` that names one of the model's associations). Render the model with `rendersOne` or `rendersMany` instead, or return its serializer builder from a `customAttribute`;
  - an endpoint with `fastJsonStringify` whose response schema lists only some of a nested model's columns, such as `this.ok({ user })` against a schema listing `email` and `name`, which works today by accident because fast-json-stringify keeps only the listed fields: render the model with a serializer in the same way.
- A serializer builder nested inside plain response data, such as `this.ok({ user: UserSerializer(user) })` or `this.conflict({ existing: [ExistingSerializer(record)] })`, is now rendered by its serializer, with the controller's serializer passthrough, as a builder sent as the data itself already was. Previously the builder itself was JSON-encoded, which sent its underlying data's own fields. Dream's `renderSerializerBuilders` finds them inside plain objects and arrays, at any depth; a builder held by another class instance is not rendered, and when the data also holds a model, no builder is rendered and the response is refused as above.
- A serializer that throws while rendering the data of an `HttpError` thrown from `psy.use` middleware, such as `throw new HttpStatusConflict(ConflictSerializer(record))`, is now answered by Psychic as a server error: a 500 with an empty body, the render's error logged and passed to `server:error` hooks, as the router answers the same failure in a controller action. The error reported carries the `HttpError` that was thrown, without its data, as its `cause` (its class, status, message and stack), logged with it and never sent, unless the render's error already has a `cause` of its own. The same holds for the refusal of an `HttpError`'s data that holds a model, from middleware or from an error helper such as `this.conflict(...)`, and for a serializer that throws while rendering an error helper's data: the log and `server:error` hooks name the error and where it was thrown, but never hold the data. Previously the error escaped Psychic's error boundary, so Koa answered it with a text 500 and `server:error` hooks never saw it.
- The error that OpenAPI request and response validation throws, `OpenapiRequestValidationFailure` or `OpenapiResponseValidationFailure`, now has a message and a `name`. Its message was empty and its name `Error`, so a response body that failed validation, answered as a server error, reached `server:error` hooks and error trackers with neither, and only the logged `errors` showed what failed. The message names what failed (the request body, query or headers, or the response body), the controller and action, and the OpenAPI document, then lists the first 5 errors by path, such as `/user/email must match format "email"` or `(root) must be number`, and counts the rest. It never includes the value that failed, and a path built from keys a client sent has its control characters escaped and is cut short after 120 characters. `name` is the class name. Responses are unchanged: a request that fails validation is still answered with a 400 and a response that fails with a 500, both with an empty body, and the error's `errors` and `target` are unchanged.

## 3.20.2

- Controllers, services and initializers are now imported one file at a time, which stops a spec run on Vitest from evaluating one of those files twice. `load('controllers', ...)`, `load('services', ...)` and `load('initializers', ...)` called the import callback for every file at once. Vitest's module runner evaluates a file a second time when the file is fetched for the first time by its absolute path, as the import callback fetches it, while a static import in another file is fetching it too. The app then held two copies of the class that file exports: Psychic registered one, and every file that imports the class statically received the other. The failures this caused were intermittent, and far more likely where Vitest starts with nothing cached, as on CI.
  - The import callback is now called for a file only once the import of the previous file has settled. The files are imported in the same order as before, and the import callback needs no change.
  - When the import of a file fails, the files after it are no longer imported. The load still rejects with the failure, which is now always that of the first failing file in import order.
  - Models and serializers are imported by `@rvoh/dream`, which makes the same change in 2.50.2. An STI base model evaluated twice left its children without the associations it declares, and `PsychicApp.init` could then fail to build an OpenAPI document with `rendersOne and rendersMany options must include dreamClass, viewModelClass, or serializer`. Upgrade `@rvoh/dream` to 2.50.2 or newer to stop that failure.

## 3.20.1

- `PsychicApp.init` is faster in apps whose endpoints take request bodies. While rendering each OpenAPI document at boot, it compiled a validator for every request body to decide whether to mark the body `required: true`, then discarded the answer, since request validation reads only the document's components. It now skips that step. Boot still renders every document and runs every serializer and `@OpenAPI` declaration check, and `psy sync` still writes the `required: true` marks, so the OpenAPI documents are unchanged.

## 3.20.0

- A json/jsonb column's shape can now be declared once on the model with `@rvoh/dream`'s `@deco.JSON(shape)`, and Psychic reads that one declaration everywhere. A serializer `attribute` or `delegatedAttribute` on the column needs no `openapi` and renders the declared shape; a model-derived request body (`params`, `only`, `including`, the legacy implicit body, and a nested `for:`) renders it instead of a bare `{ type: 'object' }`, so request validation and the generated client types now know the column's shape; and `paramsFor`, `extractParams` and `Params.for` reject a value that does not match it with a 400 (a wrong type, a missing required property, a wrong nested type, a value outside an enum), whether or not request validation is on. The declaration describes the non-null value: the column says whether it may be null, so a nullable column renders `['object', 'null']` (or `anyOf` the shape and `null`) and accepts `null`, and a non-null column rejects it. On a json[]/jsonb[] column the declaration describes each element, and the column renders as an array of it. A matching value is returned exactly as submitted, so undeclared keys pass unless the shape says `additionalProperties: false`, a number, boolean or array the shape allows passes, and no `default` is filled in; a string (or a string element of a json[]/jsonb[] column) gets a 400 whatever the shape says, because Dream would store it as raw JSON text. A json/jsonb column without `@deco.JSON` renders and casts exactly as before. Two declarations that would give the column a second shape are refused when Psychic renders OpenAPI, so at boot and by `psy sync`: a shape in the serializer's `openapi` for a `@deco.JSON` column (a description is still allowed; Dream's types already refuse a shape there), and a same-key `combining` entry in a model-derived request body. Apps re-run `psy sync` to pick up the declared shapes in their OpenAPI documents and client types. A value that does not match its shape now also fails when it is saved, whoever writes it: `@rvoh/dream` 2.45.0 checks a `@deco.JSON` column's and a `@deco.Encrypted` attribute's declared shape on every save (so an `@deco.Encrypted` row whose ciphertext no longer decrypts fails to save too), and a controller action whose save throws that `ValidationError` answers with a 400, as for any other validation. `paramsFor`, `extractParams` and `Params.for` check a `@deco.JSON` value, and a `@deco.Virtual` or `@deco.Encrypted` value whose shape is an object, an array of objects or a composition, with the same check Dream runs at save. That check knows only Dream's built-in formats (the `ajv-formats` formats, such as `date`, `email` and `uuid`, and `decimal` and `bigint`) and accepts any value for another `format`, so a format an app adds through `ajvOptions.init` on an OpenAPI document or an `@OpenAPI` endpoint is checked only by that endpoint's request and response validators, not by `paramsFor`, `extractParams`, `Params.for` or a save. A primitive `@deco.Virtual` or `@deco.Encrypted` shape (or an array of primitives) is cast and then checked with that same check against everything it declares, its enum and its other constraints (`maxLength`, `pattern`, `minimum` and the like). `@rvoh/dream` 2.46.0 is now required (2.45.0 adds `@deco.JSON`; 2.46.0 adds the shorthands below).
- `paramsFor`, `extractParams` and `Params.for` now return a `@deco.JSON` column's and a `@deco.Encrypted` property's value typed as its declared shape (an object's undeclared keys allowed unless the shape says `additionalProperties: false`, `| null` when the column allows null, and a `date` or `date-time` string also typed as a `CalendarDate` or `DateTime`), so the result type-checks against the shape when it is passed to `create`, `update` or `new`. Previously such a column was typed as `Json`, and an `@deco.Encrypted` property by whatever type was written on the model. `@rvoh/dream` 2.45.0's sync writes these types from the decorators, so apps re-run `psy sync` after adding or changing one, and type an `@deco.Encrypted` property as `DreamColumn<Model, 'property'>`, which now resolves to its shape, rather than by hand or as its backing column's `DreamColumn<Model, 'encryptedProperty'>`.
- The OpenAPI shorthands `@rvoh/dream` 2.46.0 adds, `'bigint'`, `'uuid'`, `'datetime'`, `'time'` and `'timetz'` (each also as an array and nullable), work everywhere a shorthand does: a serializer's `openapi`, an `@OpenAPI` shape, and a `@deco.Virtual` or `@deco.Encrypted` declaration, as a string or as an object's `type`. `paramsFor`, `extractParams` and `Params.for` cast such a declaration as `castParam` casts the same name: `'bigint'` to an integer string, `'uuid'` to a checked uuid string, `'datetime'` to a `DateTime`, `'time'` to a `ClockTime` and `'timetz'` to a `ClockTimeTz`, and they cast an object-form `{ type: 'string', format: 'bigint' }` (or `'clock-time'`, `'clock-time-tz'`) the same way, where a `format: 'bigint'` string was previously cast as any string. In turn `castParam` and `Params.cast` accept Dream's `'date-time'` (cast as `'datetime'`) and `'decimal'` (cast as `'number'`), with their arrays: the names they accept are now Dream's shorthands plus `'json[]'` and `'null[]'`, read from Dream, so one vocabulary serves both packages.
- **BREAKING:** a serializer `openapi` shape, an `@OpenAPI` shape, or a `@deco.Virtual`, `@deco.Encrypted` or `@deco.JSON` declaration that names a type `@rvoh/dream` does not recognize (a misspelling such as `'interger'`, at any depth) now throws when the app boots and at `psy sync`, naming it. Previously it rendered and was checked as any object. A `@deco.Virtual` or `@deco.Encrypted` declaration naming `'bigint'`, `'uuid'`, `'time'`, `'timetz'` or `'datetime'`, which only a cast past the types could write, now renders as its shorthand (for example `{ type: 'string', format: 'uuid' }`) instead of `{ type: 'object' }`; apps with one should re-run `psy sync`.
- **BREAKING:** `paramsFor`, `extractParams` and `Params.for` now enforce the shape a `@deco.Virtual` or `@deco.Encrypted` attribute declares. Previously any object passed for an object-shaped attribute, a declared enum was ignored, and a declaration that is a composition (an `anyOf`, say), or a shorthand declared as an object's `type` (`{ type: 'date' }`, `{ type: 'decimal' }`, `{ type: 'integer[]' }`), made them throw a 500. Now an object, an array of objects, a nested shape or a composition is validated against the declaration as submitted, without type coercion, and a primitive is cast as before (so `'true'` and `"5"` from a query string still pass) and then checked against the whole declaration with Dream's checker: its enum, its format and its other constraints, such as `maxLength`, `pattern` or `minimum`, with the messages Dream's checker gives (`must be equal to one of the allowed values`, `must NOT have more than 3 characters`). A `date`, `date-time`, `time` or `timetz` is checked as the string submitted, as OpenAPI checks it, and returned as a `CalendarDate`, `DateTime`, `ClockTime` or `ClockTimeTz`, so a date alone such as `'2026-11-20'` no longer passes for a `date-time` declaration, though `castParam(..., 'datetime')` still reads one; a shorthand is cast the same whether it is declared as a string or as an object's `type`, so `'date'` and `{ type: 'date' }` both return a `CalendarDate`, and `'decimal'` and `{ type: 'decimal' }` both accept `'5.5'`. A value that does not match gets a 400. The model's declaration governs, whatever the endpoint's `@OpenAPI` request body says through a same-key `combining` entry or a hand-written `requestBody`, and whether or not request validation is on. A `null` passes only when the declared shape allows it or, for a `@deco.Encrypted` attribute, its backing column does.
- A declared shape that renders as OpenAPI but that the validator `paramsFor`, `extractParams` and `Params.for` check it with cannot compile is now refused when the app boots: `@rvoh/dream` 2.45.0 compiles every declared shape in `DreamApp.init`, which `PsychicApp.init` calls (skipped, as before, by a boot that bypasses the integrity checks), naming the model, the property, the decorator and the validator's error. This covers every `@deco.JSON`, `@deco.Virtual` and `@deco.Encrypted` shape, primitive shapes included, with a `pattern` that is not a valid regular expression under the `u` flag (such as `'^\\d{3}\\-\\d{4}$'`), a `type` array naming more than one non-null type (use `anyOf`), or a keyword such as `oneOf` where a `properties` map belongs. Previously the app booted and synced, and every request that submitted the value answered with a 500, compiling the validator again each time (a primitive `@deco.Virtual`/`@deco.Encrypted` shape was cast without applying its constraints). Each validator is now built once at boot and reused by every request and every save.
- An `@deco.Encrypted({ openapi })` shape on a backing column that allows null now renders nullable, as a serializer attribute and in a model-derived request body, and `paramsFor`, `extractParams` and `Params.for` accept `null` for it, as they do for a `@deco.JSON` column: `@rvoh/dream` 2.45.0 adds `null` to the shape from the column. Previously the shape rendered and was checked exactly as declared, so `null` needed declaring in it. A `delegatedAttribute` through a polymorphic `BelongsTo` whose `@deco.Encrypted` targets differ only in whether they accept null (a backing column that allows null, or `null` declared in the shape, such as `['integer', 'null']` on one target and `'integer'` on another) now renders the shape nullable, whatever the order of the targets (two bare `@deco.Encrypted()` targets threw). **New boot failure:** a polymorphic `delegatedAttribute` whose targets mix `@deco.Virtual` with `@deco.Encrypted` over a nullable backing column now throws `PolymorphicDelegatedAttributeShapesDiffer` (at boot and by `psy sync`) unless the `@deco.Virtual` shape includes `null`, since the `@deco.Encrypted` target now renders nullable and the `@deco.Virtual` one does not; previously the first target's shape was rendered. Resolve it by adding `null` to the `@deco.Virtual` shape, or by passing a shape to the `delegatedAttribute`'s `openapi` option. Apps with such a declaration should re-run `psy sync`.
- **BREAKING:** `paramsFor`, `extractParams` and `Params.for` no longer wrap a bare value into an array for an array column (`text[]`, `integer[]`, `uuid[]`, `json[]`, …) or an array-typed `@deco.Virtual`/`@deco.Encrypted` attribute; they answer it with a 400, as they already did for an enum array column. A request body can tell a single value from a one-element array, so wrapping there hid client bugs. A single query value is still converted to an array where the query string makes it ambiguous: by `conformQueryArrayParamsToOpenapiShape` on an endpoint with query validation, and by `castParam`/`Params.cast` given an array type, both unchanged. So an endpoint without query validation whose `paramsFor`/`extractParams` relied on `?tags=red` becoming `["red"]` now gets a 400; send `?tags[]=red`, turn on query validation for the endpoint, or read the value with `castParam('tags', 'string[]')`.
- **BREAKING:** `paramsFor`, `extractParams` and `Params.for` now answer a `null` (or `undefined`) element of an array-typed `@deco.Virtual`/`@deco.Encrypted` attribute with a 400 when the declared items exclude null, in every form the array is declared in: `'integer[]'`, `{ type: 'integer[]' }` and `{ type: 'array', items: { type: 'integer' } }`. Previously the string form and the `items` form silently dropped such an element (`[1, null, 2]` became `[1, 2]`), handing the controller, and an `@deco.Encrypted` save, a different array than was sent. `null` for the whole array still passes when the declaration (or, for `@deco.Encrypted`, the backing column) admits it, and items that admit null (`items: { type: ['integer', 'null'] }`) keep their null elements. Array columns and `castParam`/`Params.cast` given an array type are unchanged.
- **BREAKING:** a serializer `attribute` or `delegatedAttribute` whose `openapi` carries a shape (a `type`, an `anyOf`/`oneOf`/`allOf`, a reference, or a primitive shorthand) for a `@deco.Virtual` or `@deco.Encrypted` attribute now replaces the model's declared shape whole, as a same-key `combining` entry replaces a request-body property. Previously it was spread one level over the declared shape, so the declared shape's `required` survived into an override that did not declare it. A description-only `openapi` still layers onto the declared shape.
- The `UseCustomOpenapiForJson` error, thrown when a serializer renders a json/jsonb column with no shape, no longer shows the `.jsonAttribute(...)` call removed from `@rvoh/dream`; it shows declaring the shape with `@deco.JSON` on the model, and passing it to `.attribute(name, { openapi })` for an undeclared column.
- **BREAKING:** a serializer `delegatedAttribute` through a polymorphic `BelongsTo` (one with several target models) to a `@deco.JSON` column or a `@deco.Virtual`/`@deco.Encrypted` attribute now reads every target model's declaration instead of only the first target's. When every target declares the identical effective shape (an `@deco.Encrypted` target's `null` from its backing column included) and, for a json column, every column is an array or none is, it renders that shape once, nullable when any target's column is nullable, whatever the order of the targets. When the declarations differ, differ in array-ness, or a target does not declare the attribute, Psychic throws when it renders OpenAPI, so at boot and by `psy sync`, naming the serializer, the attribute, the association and each target model's declaration. Previously the first target's shape was rendered, so the document depended on the order of the targets and could describe only some of the values the field carries. For a `@deco.Virtual` or `@deco.Encrypted` attribute, a shape passed to the `delegatedAttribute`'s `openapi` option still renders alone, so passing one resolves the error; a description-only `openapi` does not. A plain column delegated through a polymorphic association renders as before.
- Fix the `decimal` format check taking time quadratic in the length of the string it checks. On an endpoint that validates its request against a schema declaring `{ type: 'string', format: 'decimal' }`, a long run of digits that is not a decimal made the check backtrack, so a single request with a 400 KB string held the process for about 45 seconds. The check, which is now `@rvoh/dream` 2.45.0's, runs in linear time and accepts and refuses the same strings as before. A decimal column was not affected: it renders as `{ type: 'number', format: 'decimal' }`, and the format checks only strings.

## 3.19.3

- Fix `paramsFor` and `extractParams` answering `null` for a nullable enum array column with a 400. A client clearing such a column, for example `PATCH /pets/:id` with `{ "favoriteTreats": null }`, got `expected an array of enum values`, although the OpenAPI document renders the column as `['array', 'null']` and the generated types allow `null`. `null` now clears a nullable enum array column, as it does every other nullable column. A non-nullable enum array column still answers `null` with that 400, and a bare value that is not an array, such as `"favoriteTreats": "efishy feesh"`, is still rejected with it.
- **Behavior change:** `paramsFor` and `extractParams` now answer a `null` element inside an enum array, such as `{ "favoriteTreats": [null] }` or `["efishy feesh", null]`, with a 400, whether or not the column allows null. The OpenAPI document never allows a `null` element in an enum array, and the generated types agree, so request-body validation already rejected these requests; an app that has not turned request-body validation on (it is off by default) accepted a nullable column's `[null]` and saved it. Such a request now gets a 400. Sending `null` for the whole column still clears a nullable column.

## 3.19.2

- Fix the OpenAPI for a flattened STI value whose children each declare their own `type` enum keeping only the first child's values. A `rendersOne` with `flatten: true` of an STI base model renders every child's fields in one object (since 3.16.0), and each child's serializer may declare `type` as the one type it renders (`.attribute('type', { openapi: { type: 'string', enum: ['BalloonLatex'] } })`). The object kept the first child's schema for that key, so `type` was `enum: ['BalloonLatex']`: response validation rejected every payload of another child (in an app that validates responses, a 500), and the generated client typed `type` as the first child alone. A flattened key whose shapes each declare an `enum` now holds every shape's values (`enum: ['BalloonLatex', 'BalloonMylar']`). Apps flattening such a value should re-run `psy sync`.

## 3.19.1

- Added the internal `PsychicApp.system` accessor (the counterpart of `DreamApp.system`), which hands sibling `@rvoh/psychic-*` packages the framework internals they are built on without adding them to the public package exports. It exists in support of the new `@rvoh/psychic-studio` package (the browser-based console over your application's routes, serializers, and OpenAPI documents — install it as a dev dependency and bind it to your Psychic configuration; see that package for details) and is not for application use. Also exported the types that package needs: `RouteConfig` / `ControllerActionRouteConfig` / `MiddlewareRouteConfig` and `PackageManagerCommand` from `@rvoh/psychic/types`, and `OpenapiEndpointResponsePath`, `OpenapiRenderOpts`, `OpenapiSecurity`, and `OpenapiServer` from `@rvoh/psychic/openapi`.

## 3.19.0

- Fix overlapping service loads returning before imports and name registration finish. Concurrent callers now share the complete load outcome; failed loads preserve the original error and allow a later retry instead of caching an empty or partial registry.
- Fix `psy g:resource` writing routes that keep the app from booting when a nested resource's parent is not routed yet. Generating `v1/posts/{}/comments` before `posts` is in the routes file wrote the parent as `r.resources('posts', r => { ... })`, which routes all five of its actions, so every later boot that builds the routes (the server, specs, `psy sync`) looked for a `V1/PostsController` that nothing had generated and threw `cannot find inferred controller from provided namespace`. A parent resource the generator has to add is now written as `r.resources('posts', { only: [] }, r => { ... })`, which routes none of its own actions, and the generator prints a notice naming each parent it added this way. Missing `namespace` blocks are written as before, and a parent the routes file already declares is used as it is, with its options. Generating the parent later replaces its `{ only: [] }` with the actions it generated, keeping the routes nested in it. When the generator cannot edit the routes file and prints the blocks to add by hand, it now also says to declare a parent resource the file does not have yet with `{ only: [] }`.
- Correct the `psy sync --ignore-errors` help text. It said the flag was for "missing migrations", but the integrity checks it skips never read migrations: they check model tables against `types/dream.ts` and build the routes and OpenAPI caches. The help now says the flag skips those checks when sync first boots, so types can be regenerated while serializers or OpenAPI shapes reference something the current types don't have yet, and that the post-sync stage still runs them. `psy sync` behaves as before.
- Fix the OpenAPI document saying a request body can be left out when its schema rejects an empty one. Psychic reads a request sent without a body as `{}`, and with request validation on, a schema that rejects `{}` answers that request with a 400, but the rendered `requestBody` never set `required`, so OpenAPI read every body as optional and openapi-typescript typed it `requestBody?:`. A request body whose schema rejects an empty object is now rendered with `"required": true`, whether the schema is written out in `@OpenAPI`'s `requestBody` or derived from a model (`for:`, `params`, `only`, `including`, `combining`). Whether a body rejects `{}` is request validation's own answer: `psy sync` compiles the body's schema, with the document's `components`, through the same AJV validator and options request validation uses for that endpoint (including `validate.ajvOptions` from the openapi config and from `@OpenAPI`) and runs it on `{}`. So `required`, `minProperties`, `type`, the property defaults request validation fills in, `$ref`, `allOf`, `oneOf` (which rejects `{}` unless exactly one branch accepts it) and `anyOf` decide it exactly as they decide a request. A body that accepts `{}`, which includes every body `psy g:resource` generates, is rendered as before, with no `required`; so is one whose schema the validator cannot compile under those options, such as one whose `$ref` does not resolve, and `psy sync` does not fail on it. `required` on a nested object does not make the body required. The exported `OpenapiMethodBody` type's `requestBody` now admits `required?: boolean`. **On upgrade,** re-run `psy sync`: for each endpoint whose body now renders `required`, the regenerated openapi-typescript types require `requestBody`, so client code that calls it without a body stops compiling, and `psy diff:openapi --fail-on-breaking`, which compares against the OpenAPI files on the repository's head branch, reports `request body became required` for it and fails until the upgrade's regenerated files are merged there. This is the document catching up with what the endpoint already required, not a change to what the server accepts. Typing `data` as required in psychic-spec-helpers' request helpers is a separate change to that package.
- Fix the OpenAPI document pointing a request body at a serializer component it never emitted. A request body that references a serializer, such as `requestBody: { $serializer: SignupSerializer }`, a `$serializer` nested in a hand-written `requestBody`, or one in a model-derived body's `combining`, rendered `$ref: '#/components/schemas/Signup'`, but only the serializers a response referenced were added to `components.schemas`, so when no response used that serializer the `$ref` resolved to nothing: openapi-typescript and other clients could not resolve the body's type, request validation could not resolve the body's schema, and the `requestBody.required` check above treated the body as accepting `{}`. A serializer a request body references now reaches `components.schemas` the same way a response's does, along with the serializers it renders, and the body's `required` is read from that component. A serializer a response already uses renders as before.
- **Behavior change:** `psy g:controller` and `psy g:resource` no longer silently replace an existing controller or controller spec. When either already exists with content different from what the generator would write, the generator writes nothing (`g:resource` does not generate the model either), lists those files, and exits with an error naming the flag to re-run with. It never prompts. An identical existing file is not a reason to refuse, and an existing namespace `BaseController` is still never replaced. Both generators take a new `--overwrite` flag that replaces the differing files. On `g:resource`, `--overwrite` also replaces the model, model spec, factory and serializer files when they exist, and a new `--overwrite-psychic-only` flag replaces the controller and its spec but keeps every model-layer file that exists and writes only the missing ones, with no create migration when the model file exists. The two flags cannot be combined. Without either flag, `g:resource` also refuses when any of the model's files or its create migration already exists (Dream's generator now refuses by default), so regenerating the controller for an existing model, including filling in a parent that an earlier `g:resource` routed with `{ only: [] }`, takes `--overwrite-psychic-only`. That refusal lists Dream's existing files and names Psychic's two flags. A kept serializer file gains no admin or internal serializers, so generating an `admin/` or `internal/` resource with `--overwrite-psychic-only` for a model whose serializer file exists leaves the controller pointing at a serializer the model may not have; add it by hand. The programmatic equivalents in `@rvoh/psychic/system` take the same choices: `PsychicBin.generateController(name, actions, { overwrite })` and `PsychicBin.generateResource(route, model, columns, { ..., overwrite, overwritePsychicOnly })`, which refuse by default and throw when given both; `PsychicBin.generateResource`'s options type now names `only` (the key the generator reads) instead of `onlyActions`. `@rvoh/dream` 2.42.0, which adds the refusal and the skip mode, is now required (peer and dev dependency).

## 3.18.2

- **Behavior change:** `psy setup:sync:openapi-zustand` no longer scaffolds a client config file that the next `psy sync` deletes. The default `--output-dir` was `../client/app/api/<exportName>`, the same folder as the default `--client-config-file` (`../client/app/api/<exportName>/client.ts`), and `@hey-api/openapi-ts` deletes its output directory on every run, so accepting the defaults lost the config file (and the base URL and auth customizations in it) on the first sync. The default `--output-dir` is now `../client/app/api/<exportName>/generated`, and the config file stays at `../client/app/api/<exportName>/client.ts`. The scaffold's `import { client } from '...'` is now computed from the two paths (`./generated/client.gen` for the defaults) instead of a hard-coded `./client.gen`, so a custom layout resolves too. A `--client-config-file` (flag or prompt answer) at or inside the output directory is now rejected with an error before anything is written or installed. **If you ran this setup with the old defaults,** re-run `psy setup:sync:openapi-zustand` (the config file is rescaffolded after the overwrite confirmation), or move the config file out of the output folder and change its `import { client } from './client.gen'` to point at `<outputDir>/client.gen`; generated files left in the previous output folder can be deleted.
- Test-suite only, no runtime change: the dev dependencies `@rvoh/psychic-spec-helpers` (3.5.0) and `@rvoh/dream` (`^2.41.0`) are updated. `@rvoh/psychic-spec-helpers` 3.4.2 and later bind supertest to `127.0.0.1` inside its own request helpers; Psychic's specs that called supertest directly now go through a loopback helper (`spec/unit/helpers/withLoopbackAgent.ts`) that binds the server to `127.0.0.1` first, so on macOS a request can no longer reach another local process that holds the same port on `127.0.0.1` only. The `peerDependencies` floor for `@rvoh/dream` is unchanged.

## 3.18.1

- Fix the `serializerPassthrough` TSDoc example, which passed an `includePrivateData` flag whose obvious use is deciding whether a serializer declares private attributes. A serializer's declarations must not depend on its passthrough data: Psychic builds serializers without it to render OpenAPI, and Dream does the same at registration and for `preloadFor`, so a declaration toggled by a passthrough value is missing from the schema and, under `fastJsonStringify`, dropped from the response. The example now passes a locale that a serializer callback reads, shows the serializer side, and awaits its query (the old example called `User.all()` and `User.find(...)` without `await`). The TSDoc now states the rule. For a role-based field, have a callback return `null` for users who may not see it, with `openapi` that allows null, or choose a separate serializer in the controller.

## 3.18.0

- **Every import the Psychic generators write now takes its `.js`/`.ts`/none suffix from one setting, Dream's `importExtension`.** `psy g:resource` wrote the generated spec's spec-helpers import (`@spec/unit/helpers/authentication.js`) and `psy g:controller` wrote the generated controller's ancestor import (`./AuthedController.js`, `../BaseController.js`) with the suffix from Psychic's own `importExtension` value, while the model and factory imports in the same files took theirs from Dream's `importExtension` through `absoluteDreamPath`; an app that set only one of `psy.set('importExtension', …)` and `dreamApp.set('importExtension', …)` got two import styles in one generated file. Those imports now read Dream's setting, the one the model, factory and serializer imports already followed, and `psy.set('importExtension', …)` in `conf/app.ts` forwards its value to Dream, so that one declaration governs all of them and nothing needs to be set in `conf/dream.ts`. `PsychicApp#importExtension` now reads through to Dream and reports what the generators use; Psychic holds no value of its own. Default output is byte-identical.
- **`psy.set('importAliasPrefix', '@' | '#')` in `conf/app.ts` is now the app's declaration of the alias prefix the generators write**, and replaces 3.17.0's advice to set it with `dreamApp.set('importAliasPrefix', '@')` in `conf/dream.ts`. Psychic forwards it to Dream, which the generators read, and the new `PsychicApp#importAliasPrefix` getter reads through to Dream's value. An app that set it in `conf/dream.ts` and nowhere else keeps working.
- **Behavior change:** a `conf/dream.ts` value for `importExtension` or `importAliasPrefix` that differs from the value `conf/app.ts` sets now throws at boot (`PsychicAppConflictingDreamSetting`, naming the setting, both values and both files) instead of being silently overridden: each of the two settings is declared once, in `conf/app.ts`. A `conf/dream.ts` value equal to Dream's default (`.js`, `@`) cannot be told from no declaration and does not throw. Apps generated by `create-psychic` write the same value into both files and are unaffected; remove the `conf/dream.ts` line.

## 3.17.0

- **`psy g:resource` now writes its spec-helpers import with the alias prefix set by `dreamApp.set('importAliasPrefix', …)`.** The resource controller-spec generator imported the spec helpers with a hardcoded `@` (`import { RequestBody, session, SpecRequestType } from '@spec/unit/helpers/authentication.js'`), even in an app whose Dream setting is `#`, where every other import the Psychic generators write (`#models/…`, `#spec/factories/…`) already followed the setting through Dream's `absoluteDreamPath`. That import now reads the same `DreamApp.importAliasPrefix` setting, so an app set to `#` gets `#spec/unit/helpers/authentication.js` and its generated specs resolve through the same package.json `imports` as the rest of the app, with no path-alias rewriting step after the build. The default is `@`, so generated output is unchanged for an app that does not set it. **The default becomes `#` in Dream 3**; an app that wants to keep `@` should set it explicitly with `dreamApp.set('importAliasPrefix', '@')`. `@rvoh/dream` 2.40.0, which adds the setting, is now required.
- **`commander`, `dotenv` and `pluralize-esm` are now declared as peer dependencies.** Psychic imports all three at runtime: `commander` from `PsychicCLI`, which `@rvoh/psychic/system` loads; `dotenv` from `psychicEnvLoader`; and `pluralize-esm` from the router. Psychic found them only through the app's own copies or through Dream's dependencies, and Dream no longer depends on `dotenv`. Apps generated by `create-psychic` already list all three in their dependencies. `pluralize-esm` is a peer, not a dependency, so Psychic shares the app's copy and its inflection rules.
- **`typescript` is now declared as an optional peer dependency, and the `openapi-typescript`, `@types/koa`, `@types/koa-conditional-get`, `@types/koa__cors` and `@types/koa__router` peer dependencies are now optional.** `typescript` and `openapi-typescript` are loaded only when `sync` runs, and the `@types` packages are needed only to type-check an app, so an app can keep all of them in its devDependencies without a production install (one without devDependencies) installing them or warning that they are missing.

## 3.16.0

- **Behavior change:** a deliberate 5xx is now a handled response whether it is thrown from a controller action or from middleware. A psychic `HttpError` with a 501–510 status (e.g. `this.serviceUnavailable()`, or `throw new HttpStatusServiceUnavailable(...)` in `psy.use` middleware) and an error from Koa's `ctx.throw` with a 501–510 status (e.g. `ctx.throw(503)`) are sent with their status, are not logged as server errors, and never reach `server:error` hooks. Previously, middleware 501–510 `HttpError`s and `ctx.throw` errors were logged as server errors and passed to `server:error` hooks (the generated hook then answered 500), and a controller `ctx.throw(503)` was logged and went through the hooks: a 500 with the generated hook, or, in an app with no `server:error` hooks, Koa's plain-text status phrase. A controller `ctx.throw(503)` now answers 503 with an empty body and no error log. A `ctx.throw` error's message and other properties are never sent; the headers passed to it, such as `Retry-After` in `ctx.throw(503, { headers: { 'Retry-After': '120' } })`, are still applied. When an error is passed to `ctx.throw`, as in `ctx.throw(503, caughtError)`, Koa keeps that error's own `status` (or `statusCode`) and uses the status passed only when the error has none, so a caught upstream error carrying a 401 (e.g. a stripe-node error for a rejected API key) is answered 401, as a quiet 4xx with no log and no `server:error` hook call, not 503; Psychic leaves that as Koa decides. Psychic never sends such an error's own `headers`, which an SDK error such as stripe-node's fills with the upstream response's headers (CORS, request ids, content type), and does not apply headers passed alongside it either, as in `ctx.throw(503, caughtError, { headers })`. For a deliberate status in a controller, use Psychic's helpers (e.g. `this.serviceUnavailable()`) instead of passing a caught error to `ctx.throw`. A 500 (`this.internalServerError()`, `ctx.throw(500)`), a non-HTTP exception, a `ctx.throw(511)`, and an uncaught error from any other library that merely carries a `status` (e.g. a Google API client error mirroring an upstream 503) are still logged and passed to `server:error` hooks. To have an error tracker see the upstream failure behind a deliberate 5xx, report the caught error yourself before throwing.
- **Behavior change:** in an app with no `server:error` hooks, Psychic now answers a server error thrown from a controller action itself, with a 500 and an empty body, instead of handing the error to Koa's default error handler. That handler crashed on Psychic's own `HttpStatusInternalServerError`, whose `status` it cannot set, and on a frozen error: `this.internalServerError()`, or a redirect Psychic refuses as unsafe (e.g. `this.redirect(returnTo)` to a host not in `redirectAllowedHosts`), got no response and left an unhandled rejection, which by default stops the Node process. Any other server error got Koa's plain-text response, with the error's own status when it carried one, and lost every header already set on the response, including the secure default headers, which are now kept. Psychic logs the error once; Koa's `'error'` event, which logged it a second time, no longer fires for it, and middleware around the router no longer sees it thrown, as already in an app with hooks. In development and test, an error a `server:error` hook throws is still re-thrown to Koa so that specs see it; when Koa cannot set its `status` (e.g. a hook re-throwing the `HttpStatusInternalServerError` it was given), Psychic now re-throws a plain `Error` with the original as its `cause`, which Koa answers with a 500, instead of crashing Koa's handler, whether the hook ran for an error from a controller action or from middleware.
- **Behavior change:** a server error from a controller action now answers 500 with an empty body when the app's `server:error` hooks set no response, as the hook documentation already promised. Psychic sets that default before the hooks run. Previously a hook that only reported the error (e.g. to an error tracker), or one that threw in production, left the 200 a controller starts with, so the client got 200 with Koa's `OK` body, or the success response the action had written with `this.ok(...)` before it threw. With the generated `server:error` hook, which sets only the status, a controller's server error now answers an empty body instead of Koa's `Internal Server Error` text, and a success body written before the throw is no longer sent with the 500. Hooks now run with `ctx.status` already 500 (it was 200 for a controller's error). A server error thrown outside a controller action (e.g. in `psy.use` middleware) is now answered 500 too, whatever status it carries, unless a hook sets another status: that includes Koa's `ctx.throw(511)`, previously sent as 511, and an uncaught error from another library that carries a 5xx status (e.g. a Google API client error mirroring an upstream 503), previously sent with that status; the generated hook already set 500 for both. An action or middleware that set `ctx.respond = false` (to write the response itself through `ctx.res`) and then threw before sending anything now gets this 500 too, and a deliberate error thrown that way, e.g. `this.notFound()`, `this.serviceUnavailable()` or `ctx.throw(401)`, now gets its own answer, as described in the deliberate 5xx and 4xx entries; previously the request got no response at all, except that a controller action's server error or `ctx.throw` error in an app with no `server:error` hooks went to Koa's default error handler, as described above. A response whose headers were already sent before the error is left as it was.
- Fix a server error thrown outside a controller action sending its data to the client. When `psy.use` middleware (or another layer outside the router, such as an after-routes mount) threw `HttpStatusInternalServerError` with data, e.g. `throw new HttpStatusInternalServerError({ secret })`, the 500's body was that data (JSON for an object, text for a string, a rendered serializer for a serializer) unless a `server:error` hook replaced the body. The generated hook sets only the status, so a generated app sent it. The data is now never sent, as `HttpStatusInternalServerError`'s documentation says and as a controller action already behaved: the 500 has an empty body unless a hook sets one, and an empty body that a hook sets no longer keeps the data's `application/json` content type. The error, with its data, is still logged and passed to `server:error` hooks. The data of an `HttpError` answered with its own status (a 4xx, or a 501–510) is still sent as the body, from a controller action or from middleware.
- Fix an error thrown on a request after Psychic answered a controller action's server error going to Koa's default error handler untouched. Once an action threw a server error, an error that middleware around the router threw later on that request, e.g. `psy.use` middleware throwing after `await next()`, skipped Psychic's handling: Koa sent the error's own status, its message when the error marked it as exposed, and its `headers` (e.g. an SDK error's copy of the upstream response's headers), and dropped the headers already set, including the secure default headers; the error was never passed to `server:error` hooks; and a psychic `HttpError` or a frozen error crashed Koa's handler, leaving the request without a response and an unhandled rejection, which by default stops the Node process. Such an error is now answered like any error thrown from middleware: a deliberate HTTP error (e.g. `ctx.throw(401)`) with its status, and anything else logged, passed to `server:error` hooks and answered 500 with an empty body. In development and test, an error a `server:error` hook throws is still re-thrown to Koa so that specs see it. An error thrown from middleware after the response headers were sent still goes to Koa's handler, which only logs it; a frozen one no longer crashes that handler.
- **Behavior change:** the errors answered as quiet 4xx responses are now the same whether they are thrown from a controller action or from middleware: a psychic `HttpError` with a 4xx status (e.g. `this.notFound()`), an error from Koa's `ctx.throw` with a 4xx status (including `ctx.assert` and the wrapped form, `ctx.throw(404, caughtError)`, which Koa answers with the caught error's own status when it carries one, as described in the deliberate 5xx entry above), and the body parser's own errors (e.g. a 400 for malformed JSON, or a 413 for a body over the size limit). They are sent with their status, are not logged as server errors, and never reach `server:error` hooks; a psychic `HttpError`'s data is sent as the body, as JSON, and the body is otherwise empty (as described in the next entry). A controller `ctx.throw(404, 'widget 42 not found')` was previously logged and passed to the hooks, so it answered 500 with the generated hook, or Koa's plain-text message in an app with no hooks; it now answers 404 with an empty body, as from middleware, and the message is never sent. The headers passed to `ctx.throw` with a 4xx status, such as `WWW-Authenticate` in `ctx.throw(401, { headers: { 'WWW-Authenticate': 'Bearer' } })`, are now applied on both paths; middleware dropped them before. An uncaught error from any other library that merely carries a 4xx `status` (e.g. an API client error mirroring an upstream 401 because the server's own credentials were rejected) is now a server error from middleware too: logged, passed to `server:error` hooks, and answered 500, as from a controller action with the generated hook. Previously middleware answered it with its own 4xx status, without a log or a hook call, so a broken upstream credential reached the client as a 401 instead of the error tracker. The body parser's errors are recognized by where they were thrown, not by their shape, so a `SyntaxError` with `status: 400` thrown from `psy.use` middleware is a server error as well, and so is an error thrown by the app's own `detectJSON` or `onError` callback (passed through `psy.set('json', …)`), although the body parser calls them while parsing the body; the body parser's own error, re-thrown by `onError`, is still answered with its status.
- **Behavior change:** a psychic `HttpError` answered with its own status (a 4xx, or a 501–510) now sends its data the same way from middleware as from a controller action: as JSON, with an `application/json` content type, and with an empty body when it has none (`undefined` or `null`). A string thrown from middleware, e.g. `throw new HttpStatusBadRequest('name is required')` in `psy.use` middleware, is now sent JSON-encoded, `"name is required"`, as a controller action's `this.badRequest('name is required')` already was; previously it was sent as it is, as `text/plain`, or as `text/html` when it began with `<`, as the 3.15.1 entry said ("Other data is still sent as is"). `0`, `false` and `''` are now sent as JSON from both: a controller action sent an empty body for each (e.g. `this.conflict(false)`), and middleware for `''`. An `HttpError` with `null` data thrown from middleware, e.g. `throw new HttpStatusUnauthorized(null)`, now answers its own status with an empty body, as from a controller action; previously it answered 204 No Content, a success status. Serializers passed as data are rendered as before: from a controller action with its serializer passthrough and, on an endpoint with `fastJsonStringify`, through the endpoint's response schema for that status; from middleware without either. On an endpoint with `fastJsonStringify`, only an object or array (a rendered serializer included) goes through that schema; a string, number or boolean is JSON-encoded as it is. Previously, through a schema describing an object, a string, a nonzero number or `true` (e.g. `this.conflict('taken')`) answered 500, logged a fast-json-stringify error such as `"reason" is required!` and called `server:error` hooks when the schema had a required property, and was sent as `{}` when it had none.
- Fix a request body that fails to decompress being answered as a server error. A body sent with a `gzip`, `deflate` or `br` `Content-Encoding` that is not valid compressed data (corrupt, cut short or empty, or a deflate body that needs a preset dictionary) was logged, passed to `server:error` hooks and answered 500, because the error zlib throws for it carries no status. It is now answered 400 with an empty body, without a log or a `server:error` hook call, like malformed JSON, including when the app's own `onError` callback (passed through `psy.set('json', …)`) re-throws the body parser's error. A failure on the server's side, such as zlib running out of memory, is still logged, passed to `server:error` hooks and answered 500, and so is a zlib-shaped error that the app's `onError` throws in place of the body parser's. An unsupported `Content-Encoding` is still answered 415.
- Fix `extractParams`, `paramsFor` and `Params.for` with `array: true` answering a malformed value with a 500. A value that is not an array of objects now raises `ParamValidationErrors`, which the router answers with a 400: a single object, a string, an object with numeric keys (what a form-encoded body becomes for a list indexed past 20), or an array containing `null`, a number, a string or another array. Previously these threw a plain `Error` or a `TypeError`, which was logged and passed to `server:error` hooks as a 500, except that array elements that were numbers, strings or arrays were silently turned into `{}`. A single value is never wrapped into an array. In a controller, a missing or null `key` with `array: true` now returns `[]`, as a missing key without `array: true` returns `{}`; previously it was a 500. `array: true` without a `key` now throws an error saying a `key` is required, since request params are always an object and there is no top-level array to read; it already failed on every request, with a less clear error.
- Fix controllers generated by `psy g:resource` casting the id as `'string'` whatever the app's primary key type. Once a developer uncommented the generated loader, a malformed id (e.g. `GET /v1/places/not-an-id`) reached Postgres, which rejected it, and the request answered a 500 and ran the `server:error` hooks. The generated loader now casts the id by the app's `primaryKeyType`: `this.castParam('id', 'bigint')` for `bigint` and `bigserial`, `'integer'` for `integer`, and `'uuid'` for `uuid`, `uuid4` and `uuid7`, so a malformed id is answered with a 400. An all-digit id too large for the column still reaches Postgres and answers a 500, and a uuid written in a form Postgres accepts but `castParam` does not (braced, or without hyphens) is now a 400. The `--owning-model` help for `psy g:resource` now says the id cast follows `primaryKeyType`, instead of showing `castParam('id', 'uuid')`, which did not match what the generator wrote.
- Fix `psy g:resource` writing a second copy of a namespace or parent-resource block into the routes file. The generator found an existing block only when every block on the route below the outermost was the first one in its parent, so adding a resource to an older sibling namespace (e.g. `v1/guest/reviews` after `v1/host/...` had been generated) or nesting under a parent that was not first wrote those blocks again beside the originals. A parent declared with options, e.g. `r.resources('places', { only: ['index', 'show'] })`, got an unrestricted duplicate `r.resources('places', r => { ... })` beside it, which routed the actions `only` excluded. Converting a bare parent `r.resources('places')` to the callback form could also empty a same-named parent in another namespace. The generator now finds each block on the route wherever it sits in its parent, writes only the blocks that are missing, and converts a parent to the callback form, keeping its options (`r.resources('places', { only: ['index', 'show'] }, r => {`), only when nesting the new resource in it. Running `g:resource` again for a resource the routes file already declares no longer adds a second declaration of it. When the run generates other actions (a different `--only`, or none), the existing declaration is changed in place to route them: its options become `{ only: [...] }` listing the actions the run generated, or none without `--only`, replacing any `only` and `except` it had, and a callback on it, with the routes nested in it, is kept. Previously the second declaration's actions were routed beside the first's, so narrowing a resource with `--only` left the actions it removed routed to the regenerated controller, which no longer had them, and they answered 404. An `--only` entry the resource has no action for (`index` with `--singular`, or a misspelled action) is left out of the route as it is left out of the controller; previously it was written into the routes file, where a singular resource's `index` could take the `GET` that `show` answers and answer it with a 404. A declaration already routing the run's actions, in any order or through `except`, is left as it is. The generator skips `/* ... */` block comments, so it never edits, nests into or counts a declaration commented out that way. A resource declared more than once on the route, or with options other than `only` and `except` lists of action names (e.g. a `controller`), is left unchanged, and the generator prints its declarations and the one to write. When a block on the route is declared in a form the generator does not edit (options spanning several lines, a call split across lines, a callback whose router is not named `r` or is written `(r) =>` or `async r =>`, or a declaration ending in `;` or followed by a comment on the same line: the generator reads routes files as the prettier config create-psychic generates writes them), the routes function is indented with tabs, or no `(r: PsychicRouter)` routes function is found, it leaves the routes file unchanged and prints the route to add by hand, instead of writing a second block or, when no routes function was found, silently adding nothing.
- **Behavior change:** a `rendersOne` with a `serializer` override on an optional `BelongsTo` is now nullable in OpenAPI, as it already was without the override. For a `Place` with `@deco.BelongsTo('City', { optional: true })`, `.rendersOne('city', { serializer: CitySummarySerializer })` now renders `city` as `anyOf: [{ $ref: '#/components/schemas/CitySummary' }, { type: 'null' }]`, and with `flatten: true` it renders the flattened nullable form described in the next entry. Previously the override always rendered a bare `$ref`, so the generated client typed the association as non-null though the response sends `null` when it is absent, response validation rejected that `null`, and an endpoint with `fastJsonStringify` sent `{}` in its place. An explicit `optional` on the `rendersOne` still wins, so `optional: false` keeps the bare `$ref`. A `HasOne` is unchanged: whether it can be absent is not inferred, so pass `optional: true` when it can. Apps with this shape should re-run `psy sync`: the regenerated client types the association as nullable, which can surface type errors where frontend code reads it without a null check.
- **Behavior change:** a serializer attribute whose `openapi` is a serializer reference with `many` or `maybeNull`, e.g. `.customAttribute('rooms', () => ..., { openapi: { $serializer: RoomSerializer, many: true } })` or `{ $serializable: Room, maybeNull: true }` in an `attribute` or `delegatedAttribute`, now renders `many` as an array of the reference (`type: 'array'`, or `['array', 'null']` with `maybeNull` too) and `maybeNull` alone as `anyOf: [{ $ref }, { type: 'null' }]` (for an STI base model, `null` joins the `anyOf` of its children's references). Previously both were ignored and the document described a single object that could not be null, so the generated client typed the field wrongly, response validation rejected an array or a `null`, and an endpoint with `fastJsonStringify` sent a `null` as `{}` and failed on an array. In `@OpenAPI` shorthand, `{ $serializer: X, maybeNull: true }` (and a `$serializable` resolving to one serializer) rendered `allOf: [{ $ref }, { type: 'null' }]`, which no value matches; it now renders the same `anyOf`. Apps using these shapes should re-run `psy sync`: client types for these fields become arrays or nullable.
- **Behavior change:** the OpenAPI for a flattened serializer or `customAttribute` now describes what `@rvoh/dream` 2.39.0 renders for it, and that version is now required. Dream renders one fixed key set for a flattened value whichever shape it takes: every key the value's shape requires is rendered, as `null` where the value does not supply it (the value is null, the shape it took does not declare the key, or the callback's object left it out), with the value's own keys over that. So inside the flattened `allOf`, a `rendersOne` with `flatten: true` and a `customAttribute` with `flatten: true` now render one object: its `properties` are every key any shape of the value declares, the shapes being the nested serializer's fields (its own and those its flattened attributes spread), a hand-written shape's `properties`, and, for a value with several shapes (the children of an STI base model, the targets of a polymorphic `BelongsTo`, the members of an `anyOf` or `oneOf`, a `$serializable` reference to an STI base, or a nested union, each contributing its own shapes, with an `allOf` beside a union joined to each), the union of their keys, each with the first schema declared for it; its `required` keys are the ones Dream always renders, those a serializer among the shapes requires (`required: false` left out) and those a hand-written shape lists in `required`; and a required key's schema accepts `null` (`type: ['string', 'null']`) unless every shape is a serializer that requires it and the value is never null (an `optional` or `maybeNull` value, a shape that does not declare the key, and a hand-written shape, whose callback may leave the key out, each make it nullable). A flattened `customAttribute` with `required: false`, whose callback may return undefined and so spread nothing, requires none of its keys. Hand-written `properties` keys and `required` names follow the serializer's casing, as Dream renders them, and shorthand property schemas are expanded. A flattened value that always renders with one serializer and is never null is still its `$ref`. A key two declarations of a serializer render (its own attribute and a flattened value, or two flattened values) holds the one rendered last, so it now belongs to the later declaration only: the earlier declaration leaves it out of its `properties` and `required`, and a `$ref` whose key is rendered over is replaced by its fields. The shapes and keys come from Dream (`DreamApp.system.flattenedOpenapiVariants` and `DreamApp.system.nullFlattenedOpenapiKeys`, the walk Dream's own renderer uses), replacing Psychic's own walk of the nested serializers, so the document cannot drift from what Dream renders. Previously a flattened optional `rendersOne` rendered `anyOf: [{ $ref }, { type: 'null' }]`, which a flattened object can never match as `null`, so response validation rejected a null association unless every nested field accepted `null`; a flattened `maybeNull` `customAttribute` was not nullable at all; the keys Dream renders as `null` beside a value were not in the document, so response validation rejected them and an endpoint with `fastJsonStringify` dropped them; and a key rendered over by a later declaration kept the earlier declaration's schema. fast-json-stringify (6.4 through 7.1) serializes an `allOf` by merging its members, and loses a `$ref` that is a direct branch of a member's `anyOf`, so the schema Psychic compiles for it wraps each `$ref` branch of an `anyOf` or `oneOf` as `allOf: [{ $ref }]`, which validates identically; the OpenAPI document is unchanged. `flatten: true` with `many` renders as before (the reference alone). Apps using these shapes should re-run `psy sync`: client types for a flattened value become one object whose fields are nullable where Dream may send `null`.
- Fix an optional `delegatedAttribute` over an enum rendering an OpenAPI schema that rejects `null`. When a delegated attribute is optional (`optional: true`, or inferred from an optional `BelongsTo`), Psychic adds `null` to its schema's `type`, but it left the schema's `enum` or `const` as it was, so delegating a non-nullable enum column, or an STI `type`, through an optional association, e.g. `.delegatedAttribute('balloon', 'type')`, rendered `{ type: ['string', 'null'], enum: ['BalloonLatex', 'BalloonMylar'] }`, and response validation rejected the `null` sent when the association is absent. It now renders `enum: ['BalloonLatex', 'BalloonMylar', null]`, as a nullable enum column already does. The same applies to a hand-written `openapi` `enum`, including one over a nullable column whose `type` already allowed `null`, and a `const` now becomes an `enum` of its value and `null`. A hand-written `openapi` that applies a subschema beside its `type` (`allOf`, `anyOf`, `oneOf`, `not`, `if` or `$ref`), which can still reject `null` once the `type` allows it, now renders as `anyOf: [<schema>, { type: 'null' }]`. This was broken since 3.10.0. For an enum, the generated client types and `fastJsonStringify` output are unchanged, and response validation accepts the `null` once the app restarts. Apps with these fields should re-run `psy sync` to add the `null` to the committed document; `OpenApiSpecDiff` reports each one as `response-property-enum-value-added`.
- Fix a `description` or `summary` written beside an `allOf`, `anyOf` or `oneOf` in an OpenAPI shape being left out of the OpenAPI document. Both are now kept, in the components rendered for serializers, e.g. a serializer attribute's `openapi: { description: 'in cents, or a label', anyOf: [{ type: 'integer' }, { type: 'string' }] }`, and in inline `@OpenAPI` `responses` and `requestBody` schemas. A `description` beside a combinator in a `responses` entry, e.g. `responses: { 201: { description: 'the pet or its id', anyOf: [...] } }`, now appears in that response's schema, as it already does for an object-shaped entry; the response's own description is unchanged. Every other key beside a combinator is still left out, `type` included: a combinator applies to every value, `null` included, so `type: ['object', 'null']` beside an `anyOf` could never let `null` through. To make such a value nullable, list `{ type: 'null' }` as one of its branches: `anyOf: [<shape>, { type: 'null' }]`. Apps with these shapes should re-run `psy sync` to add the descriptions to the committed document.
- **Behavior change:** `setCookie`, on a controller or a `PsychicSession`, now honors `expires`: `this.setCookie('invitation', token, { expires })` sends a cookie that expires on that date. Previously Psychic sent a `maxAge` with every cookie (the call's own, else the app's `cookie` `maxAge` from `psy.set('cookie', ...)`, 14 days in a generated app, else 31 days), and the cookies library replaced `expires` with the expiry computed from it, so the cookie lasted that long instead. A cookie set with `expires` and no `maxAge` now gets no default `maxAge`, so an `expires` in the past deletes the cookie; code copied from the old `setCookie` TSDoc example, `{ expires: new Date('2025-12-31') }`, now sets a cookie that has already expired. When both are passed, `maxAge` still wins. An `expires` that is not a valid `Date` (e.g. `new Date('garbage')`) is ignored, as before. Cookies set without `expires`, including the session cookie `startSession` sets, are unchanged.
- Fix three descriptions in `psy g:resource --help` that did not match what the generators write. A namespaced `belongs_to` such as `Health/Coach:belongs_to` creates a `coach_id` column and a `coach` association, named for the last segment of the model name; the help said `health_coach_id`. The `Model@alias` example claimed the alias strips the namespace from the generated names, which the generator already does without one; it now shows an alias avoiding a collision, `Sports/Coach@sports_coach:belongs_to` beside `Health/Coach:belongs_to`, which would otherwise both create `coach_id`. `--sti-base-serializer` said both base serializers include the `type` attribute; it now says that, when a `type` column is passed, the summary serializer (which the generated `index` action renders) renders `type` and the default inherits it with `@rvoh/dream` 2.36.0 or newer, while an older Dream renders `type` only in the default serializer. The same wrong lines in `psy g:model --help` and `psy g:migration --help` come from Dream and are unchanged.
- Fix the `@OpenAPI` option docs for `fastJsonStringify` and `security`. The `fastJsonStringify` doc said fast-json-stringify was on by default and that `true` switched to `JSON.stringify`. It is the reverse: the option defaults to `false`, and `true` serializes responses through the endpoint's OpenAPI response schema. The doc now also says what that changes (keys the schema does not declare are dropped, values that do not match it are coerced, and a missing required property throws) and that a status with no response schema is still serialized with `JSON.stringify`. The `security` example did not compile: `security` was shown as an object; it is an array of security requirements, `security: [{ customAuth: [] }]`. The doc now says that it applies to the endpoint instead of the document's `defaults.security`, that `security: []` documents an endpoint requiring none, and that Psychic does not enforce it. Behavior is unchanged.
- **Behavior change:** `this.respond(...)` now sends the success status the endpoint's OpenAPI document shows. An `@OpenAPI()` with no model, view model, serializer or `status` documents its success response as a 204 No Content, and `this.respond()` there now answers 204 with no body; previously it sent 200 with a `{}` JSON body (or the data passed), so a typed spec asserting the documented 204 failed, and a client generated from the document expected no content. A 204 cannot carry a body, so passing data on a 204, e.g. `this.respond({ id })` or `this.respond(null)`, now throws an error naming the controller and action, which is logged, passed to `server:error` hooks and answered 500, instead of the data being dropped; an explicit `status: 204` already sent 204 and silently dropped the data, and now throws too. When the decorator's `responses` declares a 200, 201 or 204, which replaces the success response Psychic writes automatically, `this.respond(...)` now sends a status `responses` declares, with or without a model: e.g. `@OpenAPI(User, { responses: { 201: { ... } } })` now sends 201, not 200, and an explicit `status` that `responses` does not declare yields to the documented one. When the document shows several success statuses, `this.respond(...)` sends `status` when the document shows it, else 200 when the document shows a 200, else the lowest. The status comes from the endpoint's own decorator, so every OpenAPI document the controller's `openapiNames` puts it in shows it; a 2xx that a document's `defaults.responses` adds to every endpoint is never sent. Endpoints with no `@OpenAPI` decorator, and those whose document shows a 200 (e.g. a model, view model or serializer with no `status`), still get 200; `this.ok(...)`, `this.created(...)`, `this.noContent()` and the other render helpers are unchanged. An endpoint that should send data with `this.respond(...)` needs a documented success response that carries it, e.g. a model, view model or serializer on the decorator, or a `responses` entry. The `respond` and `status` docs, which said `this.respond(...)` sends 200 when `status` is not passed, now say this, and the `status` doc now gives the document's defaults: a 200 when a model, view model or serializer is passed, and a 204 when none is.
- Fix the `psy.set('openapi', ...)` option docs for `defaults`, whose examples did not compile. The header example, shown three times (once in place of a `responses` example), gave a header `type` and `enum`; a header takes `required` and an optional `schema`, e.g. `locale: { required: false, schema: { type: 'string', enum: ['en-US', 'es-ES'] } }`. `security` was shown as an object; it is an array, `security: [{ myHttpAuth: [] }]`. The `securitySchemes` example was missing a comma, and the `components` example was not a schema. The `responses` doc said Psychic's default error responses include 422; they are 400, 401, 403, 404, 409 and 500, with no 422 because Psychic answers validation failures with a 400. It now shows a `responses` example in the rendered OpenAPI shape that `defaults.responses` takes (a `$ref` to a response defined in `components.responses`, or a `description`), not the `@OpenAPI` decorator's shorthand. The `info` example's `version` is now a string, and the `suppressResponseEnums` example for a named document now passes the `outputFilepath` a named document requires. Behavior is unchanged.
- Fix `PsychicApp`'s `jsonOptions`, `corsOptions` and `cookieOptions` getters being typed as always returning options. Each returns `undefined` when the app never calls `psy.set('json', …)`, `psy.set('cors', …)` or `psy.set('cookie', …)`, and is now typed that way, so code that reads a property of one without handling `undefined`, e.g. `PsychicApp.getOrFail().jsonOptions.jsonLimit`, is a compile error instead of a `TypeError` at runtime in an app that never set the option. The `BodyParserOptions` type is unchanged. Only the types changed; behavior is unchanged.
- Fix the `castParam` doc for `allowNull` with dot notation. It said, as did the 3.13.0 note, that an absent value at any depth returns `undefined` except with the `'null'` expected type, which returns `null`. That exception holds only for an absent leaf. An absent dot-notation intermediate returns `undefined` for every expected type, including `'null'` and OpenAPI schemas: `this.castParam('user.role', 'null', { allowNull: true })` returns `undefined` when the request has no `user`, and `null` when it has a `user` with no `role`. The doc now says so, and also says that a `null` intermediate, like an array or any other non-object one, is invalid dot notation and raises `ParamValidationError` even with `allowNull`. Behavior is unchanged.
- `@rvoh/psychic` no longer requires `typescript` to be installed when an app imports `@rvoh/psychic/system` in production (e.g. for `I18nProvider` or `PsychicImporter`): `PsychicBin.syncTypes` now loads its helper (the psychic types builder, which imports `typescript`) lazily, as `syncOpenapiTypescriptFiles` already did, so a production install without devDependencies no longer fails at import time with `Cannot find package 'typescript'`. A lint rule now fails if any other file under `src` imports `typescript` or `openapi-typescript`, or statically imports one of the files that do, so no package export can reach them through its static import graph again. (`@rvoh/dream` before 2.37.0 imports `typescript` itself from its main entry, so with those versions a production install still needs it; from 2.37.0 Dream loads it only when `sync` runs.)
- Fix the i18n function from `I18nProvider.provide` interpolating values incorrectly. It replaced only the first occurrence of each placeholder, so `'%{name} booked %{place}. Thanks, %{name}!'` with `{ name: 'Bruno', place: 'Denver' }` rendered `Thanks, %{name}!`; it expanded `$` replacement patterns in a value, so `{ price: '$$5' }` rendered `$5` and `$&` or `$'` pulled in parts of the translation; and a value containing another placeholder, such as `{ name: '%{place}' }`, was itself interpolated. Every occurrence of a placeholder is now replaced, and each value is inserted exactly as given, as the `provide` doc already said. A placeholder with no supplied value is still left as written, and an `undefined` or `null` value still throws. **Behavior change:** a placeholder is `%{`, a name containing neither `{` nor `}`, and a closing `}`, so an interpolation key containing a brace (`{` or `}`), such as `{ 'a}b': 'x' }` or `{ 'a{b': 'x' }`, now throws an error naming the key; a `}` key previously replaced the first `%{a}b}` in the translation. A literal `%{` with no closing brace, as in `'Type %{ to insert a variable, %{name}'`, stays as written and the placeholder after it is still interpolated.
- **Behavior change:** `validate: { all: false }` in `psy.set('openapi', ...)` now turns validation off even when a per-target flag is set, as it already did in an `@OpenAPI` decorator's `validate` option. `{ all: false, requestBody: true }` used to validate request bodies at the app level, because only `all: true` had an effect there; it now validates nothing. An explicitly set `all` overrides `requestBody`, `responseBody`, `headers` and `query` wherever `validate` is given. To validate only some targets, leave `all` out and set those flags. `{ all: true }` and per-target flags without `all` behave as before, and an `@OpenAPI` decorator's `validate` still overrides the app's for each flag it sets: the decorator's `all` when it is set, else the decorator's flag for the target, else the app's setting for that target.
- **Behavior change:** `getCookie`, on a controller or a `PsychicSession`, now returns `null` for a cookie whose value cannot be decrypted (tampered with, garbage, or encrypted with a key that is neither the current nor the legacy cookie key), as it does for a missing cookie, and logs nothing (as Rails does), since any client could otherwise write a log line on every request. The cookie is left in place. Previously the `DecryptionError` or `DecryptionRotationError` from `@rvoh/dream` propagated to the app, by design, so any client could send `Cookie: auth_token=garbage` to an action that reads a cookie and get a 500; an authenticating before-action now answers it as logged out (e.g. 401). This reverses that earlier "decryption errors propagate" behavior. Errors that point at an app or configuration bug still throw: a `DecryptionParseError` (the value decrypted but is not JSON) and a configured current or legacy key of the wrong length when the cookie value is well formed. A malformed value fails before the key is used, so it is read as absent even under such a key; a production app with a wrong-length key fails at boot, and other environments only warn.
- **Behavior change:** the i18n function from `I18nProvider.provide` now falls back to the base locale, the `singleLocaleKey` passed to `provide` (e.g. `'en'`), for a key missing from the requested locale. With an `es` file that lacks `places.style.cottage`, `i18n('es-ES', 'places.style.cottage')` now returns the base locale's text, interpolated as usual, instead of the dotted key `'places.style.cottage'`; a key missing from both still returns the dotted key. A locale whose language `allLocales` lacks (e.g. `'de-DE'`), or a missing locale, now falls back to the base locale's file rather than to a hardcoded `en` file. An app whose base locale is `en` sees no change; an app whose base locale is not `en` now gets the base locale's text there, where it used to get the `en` file's text, or a `TypeError` when it had no `en` file. A key now resolves only when its full path does: a string at an ancestor of the key (an `es` file with `account: 'Cuenta'` asked for `account.title`) is no longer returned as the translation, and the lookup falls back to the base locale.
- Add `I18nProvider.localeDifferences(allLocales, singleLocaleKey)`, which compares every locale with the base locale and returns one readable line per difference: a missing key, a key the base locale lacks, a string where the other has nested translations, and a translation whose `%{…}` placeholders differ from the base's. It returns `[]` when every locale matches. Psychic never runs it; call it from a spec with the arguments you pass to `provide`, e.g. `expect(I18nProvider.localeDifferences(locales, 'en')).toEqual([])`, to catch a locale that would fall back before a user sees it.

## 3.15.3

- Set the development Node.js types to Node 26 while retaining runtime compatibility with Node 24 and newer. Node 26 is now the primary CI and release runtime, with Node 24 retained in the build, lint, and unit test matrix.

## 3.15.2

- Update Ajv, fast-json-stringify, and Supertest; refresh the dependency graph to resolve the fast-uri and qs security advisories.

## 3.15.1

- Fix serializer builders being sent without being rendered. Passing a serializer to an error helper, e.g. `this.conflict(BookingConflictSerializer(booking))`, or to `this.nonAuthoritativeInformation(...)` (203), sent the builder's internals to the client instead of the rendered body. That included every attribute of the underlying model, whatever the serializer exposed. The same happened when middleware (e.g. `psy.use`) threw an `HttpStatus*` error carrying a serializer. Serializer builders, and arrays of them, are now rendered. From a controller they are rendered the same way success responses render them: with the controller's `serializerPassthrough` data and render options, with or without `fastJsonStringify`. This matches an `@OpenAPI` `responses: { 409: { $serializer: BookingConflictSerializer } }` declaration. From middleware there is no controller, so they are rendered without passthrough data. `this.internalServerError(...)` is unchanged: its data is never sent. Other data is still sent as is.
- Export `OpenapiResponsesOption` from `@rvoh/psychic/openapi`: the type of the `@OpenAPI` decorator's `responses` option. Annotate a `responses` object shared across several actions with it, e.g. `const conflictResponses: OpenapiResponsesOption = { 409: { $serializer: BookingConflictSerializer } }`, so it is accepted by `@OpenAPI(..., { responses: conflictResponses })`. The existing `OpenapiResponses` export is the rendered OpenAPI document's shape, not the decorator's input, and is now documented as such.

## 3.15.0

- Map Dream's `CannotSaveMissingDream` to HTTP `404`, matching `RecordNotFound`, when a persisted record is deleted before a concurrent update saves it. Requires `@rvoh/dream` `^2.31.0`.

## 3.14.0

- Removed `MissingControllerActionPairingInRoutes` from the `@rvoh/psychic/openapi` exports. It is an internal control-flow signal, thrown by the OpenAPI endpoint renderer when an `@OpenAPI`-decorated method has no matching route and caught by the OpenAPI document generator to implement `bypassMissingRoutes`. Psychic applications have no reason to throw it and no code path that can usefully catch it, so its export was accidental surface rather than public API. The class itself is unchanged and still reported in the same way — an `@OpenAPI` decorator with no matching route still fails with the same message — only the export is gone.

## 3.13.0

- **Behavior change:** `castParam` with `allowNull: true` now consistently preserves nullish input for primitive-literal and RegExp expected types: an absent value at any depth returns `undefined`, except when the expected type is `'null'`, which returns `null` because null is the requested type; an explicitly `null` leaf returns `null`. Previously, an absent dot-notation intermediate returned `null`, and direct RegExp validators rejected nullish leaves despite `allowNull`. This preserves the distinction between omission and explicit clearing in partial updates and makes direct RegExp validators behave like the equivalent string `match` option. Callers that relied on an absent nested object producing `null` should handle `undefined` instead. A `null` dot-notation intermediate remains invalid input, but now produces `ParamValidationError` rather than allowing a `TypeError` to escape. OpenAPI-schema leaves remain governed by their schema.

## 3.12.0

- **Behavior change:** client enum syncing is now OpenAPI-driven and per-spec, replacing the pg-catalog dump that exported every database enum (and required a live database). `setup:sync:enums` now takes named arguments instead of a positional outfile — `setup:sync:enums <outfile>` becomes `setup:sync:enums --openapi-name=<name> --output-file=<path>` (`--openapi-name` is optional and defaults to `'default'`; old positional invocations fail loudly) — and the generated initializer bakes the chosen spec name into its `PsychicBin.syncClientEnums` call.
  - The synced enums file now contains only the enums reachable from the selected spec's rendered surface (serializer attributes and model-derived request bodies), and each export carries only the spec-visible value set — the union of the values that spec's sites actually render. Enums with no pg type name (hand-written serializer enum shapes, virtual columns, `@OpenAPI` blocks) and values hidden by serializer `enum:` overrides are no longer exported. Consequently, previously exported consts and values can vanish from the enums file on the first re-sync with no change to how you invoke anything — review the diff of your synced enums file after upgrading.
  - Enum collection renders the spec in memory: the enum sync itself needs no database connection, and specs with `suppressResponseEnums: true` still export real enum values (collection happens upstream of suppression).
  - Existing generated initializers calling `syncClientEnums(outfile)` keep working and sync the `'default'` spec. An unregistered OpenAPI spec name fails loudly — before anything is written — with the registered names listed, in both the setup command and `syncClientEnums` (previously an unknown name would have silently produced an empty enums file).
  - The generated initializer's filename is derived from the spec, the way the zustand/redux setup commands derive theirs from `--export-name`: the `'default'` spec generates `sync-enums.ts`, any other spec generates `sync-enums-<name>.ts`. `setup:sync:enums` takes no `--initializer-filename` option — an app with one front end per OpenAPI spec runs the setup once per spec, each with its own `--output-file`, and each run owns its own initializer (two initializers pointed at the same output file will overwrite each other on every sync).
  - Re-running `setup:sync:enums` for the same spec when its generated initializer already exists with different content now prompts for confirmation and overwrites on yes, instead of silently leaving the old initializer in place (byte-identical re-runs still silently no-op; without a TTY, or with the prompt bypassed, the command fails with a clear message naming the existing file). Pass `--overwrite` to pre-give that consent for non-interactive use (agents, CI).
- Fixed `--initializer-filename` being ignored by `setup:sync:openapi-typescript`: the action destructured the option under the wrong name, so its value was always `undefined` and the default initializer filename was always used. The adjacent wrong `.d.ts` template-literal cast (the generator expects a `.ts` initializer filename) is reconciled as part of the fix. Known limitation: a re-run with a different `--initializer-filename` sees no existing file, prompts nothing, and leaves the previous initializer's `cli:sync` hook live — remove the superseded initializer manually to avoid double-syncing.
- The synced enums file's exported type per enum drops its `Values` suffix: the type formerly emitted as `BalloonColorsEnumValues` is now `BalloonColorsEnum`, matching Dream's `db.ts` convention (the intended suffix-strip regex in the generator never matched). The const `BalloonColorsEnumValues` survives unchanged — value imports and `(typeof BalloonColorsEnumValues)[number]` still compile — so only type-position annotations of the old name break. Migration: `const color: BalloonColorsEnumValues` → `const color: BalloonColorsEnum`.
- **Behavior change:** every `setup:sync:...` command (`setup:sync:openapi-redux`, `setup:sync:openapi-zustand`, `setup:sync:openapi-typescript`) now prompts once, before writing anything, when a re-run would overwrite existing files with different content — listing every affected path. This replaces two silent prior behaviors: silently skipping existing files (the redux initializer and api file, and the zustand client config, kept their old content on re-run — leaving them out of step with the freshly rewritten redux codegen JSON) and silently overwriting them (the openapi-typescript initializer and the redux codegen JSON were replaced with no prompt). Declining leaves all files untouched, byte-identical re-runs silently no-op, and without a TTY (or with the prompt bypassed) the commands fail with a clear message before any write — so `setup:sync:openapi-typescript` (and fully-specified `setup:sync:openapi-redux`/`setup:sync:openapi-zustand`) re-runs that succeed unattended today start erroring in non-interactive contexts; each command accepts `--overwrite` to pre-give the consent the prompt would ask for (the error text names the flag), replacing differing files without prompting. Confirming overwrites the user-customizable scaffolds (the redux api file and the zustand client config, which typically carry your baseUrl/auth code), discarding any local edits. The renamed-target limitation noted above applies to these commands too: changing `setup:sync:openapi-typescript`'s `--initializer-filename` or the redux/zustand `--export-name` renames the targets, skips the confirmation, and leaves the old initializer's `cli:sync` hook live.

## 3.11.3

- Psychic's two `paramSafeColumnsOrFallback` call sites now reach the member through a typed bracket-access back-door — cast to `(this: T) => string[]` and invoked with an explicit receiver — so psychic keeps compiling and linting when dream makes `Dream.paramSafeColumnsOrFallback` `private static` (dream 2.26.0, closing the explicit route back to advertising a model's whole writable surface in OpenAPI request bodies). No consumer-observable behavior change. Also corrects a stale dream line-range citation in a `paramSafeColumnNamesFromCliTokens.ts` comment. (Shipped in #532, which landed without a bump; this release carries it.)

## 3.11.2

- Errors thrown while generating the per-`openapiName` OpenAPI cache during `PsychicApp.init` (e.g. a serializer misconfiguration) are now wrapped with context naming the step and the failing document — "Failed to generate the OpenAPI document 'default' during PsychicApp.init." — with the original error preserved via `{ cause }` (and its message embedded). Previously the underlying error propagated raw, with nothing tying it to OpenAPI generation or identifying which document failed. Other documents and the success path are unchanged.

## 3.11.1

- Added `boolean` / `boolean[]` to the "supported types" list in `baseColumnsWithTypesDescription` (`g:resource --help` and other generators sharing this help text), which previously documented every other column shorthand type except `boolean` even though it is a fully-supported column type.

## 3.11.0

- `psy diff:openapi --fail-on-breaking` now exits nonzero when the diff tooling itself fails (oasdiff invocation error, spec file missing on the current branch, head-branch spec unreadable), instead of reporting "no breaking changes" and passing the CI gate. Tool failures throw a new `OpenApiSpecDiffToolFailureError` whose message explicitly distinguishes "the diff tool failed (inconclusive)" from "breaking changes found". Failed oasdiff invocations are now propagated as structured errors rather than string-matched on `'Command failed'`, and a failed head-branch retrieval for one file is recorded as that file's error (other files are still compared) instead of aborting the whole run with a raw error. Without `--fail-on-breaking` (informational mode), tool failures are printed loudly but the exit code is unchanged. A genuine no-changes run still exits 0, and the breaking-changes path is unchanged.
- Server lifecycle correctness:
  - `PsychicServer#start` now rejects when the underlying `listen` fails (e.g. `EADDRINUSE`, `EACCES`). Previously the bind error escaped as an uncaught `'error'` event and the start promise hung unsettled forever.
  - SIGINT/SIGTERM graceful shutdown can no longer hang or leave the process alive: shutdown is bounded by a 15s timeout (`PsychicServer.SHUTDOWN_TIMEOUT_MS`); a failing or hung `server:shutdown` hook (or db close) logs at error level and exits with code 1; a clean shutdown still exits 0. Previously a rejecting shutdown hook was an unhandled rejection that could leave the process ignoring subsequent SIGTERMs, and the exit code was always 0 even after partial shutdown failure.
  - `PsychicServer#boot` failure rethrows now preserve the original error via `{ cause }` instead of dropping its class and stack.
- `server:error` hooks now cover errors raised outside the router. Psychic mounts an error-boundary middleware outermost in the Koa middleware stack, so errors thrown from the body parser, cors callbacks, custom `psy.use` middleware, and after-routes mounts are captured and escalated to `server:error` hooks (awaited, with response control via `ctx`) instead of following Koa's default path, where the hooks never ran. Errors carrying a 4xx status (e.g. a body-parser 400, or an `HttpError` thrown from custom middleware) render as that status — honoring `HttpError#data` as the response body — and never reach the hooks. Errors thrown from controller actions are processed by the router exactly as before, and a single request can never run `server:error` hooks twice. Psychic also registers a minimal app-level `'error'` listener so the residual errors Koa surfaces outside the boundary (errors thrown after headers were sent, response-stream failures) are logged through the configured psychic logger. NOTE (existing behavior, now documented): once any `server:error` hook is registered, psychic considers the error handled and does not re-throw it to Koa.

## 3.10.1

- Tightened the inferred return type for `Params.for`, `Params.extract`, `PsychicController#paramsFor`, and `PsychicController#extractParams` so optional extracted keys no longer also include `undefined` in their value unions. This matches runtime behavior, where missing or explicitly `undefined` request values are omitted from the returned object. Nullable columns still infer `T | null`, and `{ array: true }` returns the same tightened element type for nested model-array request bodies.

## 3.10.0

- Security hardening (audit 2026-07-01):
  - `castParam` / `Params.cast` gained `maxLength`/`minLength` (for `string`) and `minimum`/`maximum` (for `number`/`integer`/`bigint`) options so the request-boundary enforcer can express length and numeric-range bounds, not just `enum`/`allowNull`/`match`. Constraints are applied after type coercion and throw `ParamValidationError` on violation; option names mirror JSON-schema/OpenAPI. For array casts (`string[]`, `integer[]`, etc.) the bounds are enforced element-wise, and `bigint` range checks compare without precision loss.
  - Tightened numeric coercion in `castParam` / `Params.cast`. BEHAVIOR CHANGE (these inputs now return `400` instead of coercing): `number` casts reject non-finite and non-decimal string forms — `"Infinity"`, `"NaN"`, magnitude overflows like `"1e999"` (which `Number()` turned into `Infinity`), and hex/octal/binary literals like `"0x10"` (which coerced to `16`); a non-finite JS `number` value is likewise rejected. `integer` casts reject values outside the JavaScript safe-integer range instead of silently rounding a long digit string (e.g. a 40-digit number) to a nearby float — cast such values as `bigint` to preserve them exactly. Ordinary decimals, floats, scientific notation (`"1e3"`), and normal integers are unaffected, and `bigint` still handles arbitrarily large values.
  - Fixed `Params.for` throwing an uncaught `TypeError` (HTTP `500`) when an array-enum column received a non-array value instead of an array. The branch set an error message but neither returned nor threw, then ran `.map` on the non-array. It now rejects a non-array value with a `400` `ParamValidationErrors` (`expected an array of enum values`); a proper array still has each element validated against the enum. Single-value query arrays are conformed to arrays upstream in `conformQueryArrayParamsToOpenapiShape`, so no coercion is performed on this mass-assignment path.
  - `PsychicApp.init` now validates the `legacy` cookie encryption key (`encryption.cookies.legacy`) at boot when present, using the same fail-closed-in-production check already applied to `current`. Previously only `current` was validated, so a malformed `legacy` key passed boot and only surfaced as a runtime `500` at the first legacy-fallback cookie decryption. The boot error now names whether the `current` or `legacy` key is invalid.

## 3.9.0

- BREAKING: model-derived `@OpenAPI` request bodies no longer implicitly advertise every param-safe column. When a model-derived `requestBody` is given no `params`/`only` (and no `combining`/`required`/pagination body param), the default is now to advertise NO model columns: a top-level model-derived `requestBody` is omitted entirely, and a nested `{ for: Model }` sentinel renders an empty object. This prevents database-level structure from leaking into the generated OpenAPI shape by default. Endpoints that should advertise settable columns must now list them explicitly via `requestBody: { params: [...] }`. Explicit `params`/`only` behavior is unchanged, and the runtime `paramsFor`/`extractParams` allowlists are unaffected.
- Added an opt-in `legacyImplicitRequestBodyParams` flag on the OpenAPI config (covering both the default and named specs) that restores the previous implicit-all behavior. It is a deprecated escape hatch intended to ease migration.

## 3.8.6

- Fix hand-written OpenAPI response schemas using `$serializable` with an STI base model so they now emit the same `anyOf` union of child serializers that serializer-derived rendering already produces. Non-STI `$serializable` responses and STI keys that resolve to one shared serializer keep their existing single `$ref` shape.

## 3.8.5

- Remove the default `ValidationErrors` OpenAPI response component and document `400` as the preferred status for deliberate user-facing validation error payloads. Psychic still supports explicit `422` responses and `unprocessableContent(...)`; automatic validation rescue paths continue to return bare `400` responses.

## 3.8.4

- String array params now trim each string element before validation/casting, matching scalar string params. This fixes enum-backed string arrays in `castParam`, `extractParams`, and `Params.for` rejecting otherwise-valid values with leading or trailing whitespace.

## 3.8.3

- upgrade to pnpm@11.9.0; add strictDepBuilds: false and deny esbuild/puppeteer build scripts in pnpm-workspace.yaml

## 3.8.2

- switch to Github action publishing to npmjs.com

## 3.8.1

- OpenAPI generation no longer advertises `422` ValidationErrors as a default response on every endpoint. Psychic's automatic validation rescue paths for Dream validation errors, OpenAPI request validation failures, and param validation errors return `400` by design; `422` remains available only when an endpoint explicitly raises it, such as through `unprocessableContent(...)`.

## 3.8.0

- `Params.for` and `PsychicController#extractParams` now cast and validate Dream virtual columns, including `@Encrypted` fields, from their declared OpenAPI metadata instead of passing them through unchecked. This makes virtual param handling match concrete Dream columns: `@Virtual(['string', 'null'])` and nullable `@Encrypted` params reject non-strings while allowing `null`, and virtual array shorthands such as `string[]` are cast through the same array path used for database-backed array columns.
- `@OpenAPI` model-derived `requestBody` allowlists now use `params` as the canonical key (`requestBody: { params: paramSafeColumns }`) to match the explicit `extractParams(Model, paramSafeColumns)` flow. The previous `only` key still works as a deprecated compatibility alias, including inside nested `{ for: Model }` request-body shorthand and `OpenAPI.forDream(Model, ...)`, but newly generated `create` / `update` scaffolds emit `params` so the documented request shape and runtime extraction call both read as explicit request params.

## 3.7.0

- `g:resource` controllers generated in the `internal` namespace now scope queries to the authenticated internal user the same way default-namespace controllers scope to the current user — `this.currentInternalUser.associationQuery('posts')` / `this.currentInternalUser.createAssociation('posts', …)` — instead of reaching every record in the system via direct model access. Previously the `internal` namespace was treated identically to `admin`, lifting all owner scoping; that meant a generated internal resource defaulted to letting any authenticated internal user read and mutate any record, an unsafe default for a scaffold. The `admin` namespace is unchanged (still unscoped by default), and supplying `--owning-model` still scopes to that model in either namespace. The generated resource spec gains the matching "created by another InternalUser" omission/not-found/not-updated/not-deleted contexts. Generated scaffolds are emitted commented-out, so this only affects newly generated code — no runtime behavior in existing apps changes.

## 3.6.0

- Migrate the JSON/body middleware from the legacy `koa-bodyparser` to the officially-maintained `@koa/bodyparser` (`^6.1.0`), keeping psychic current with the koa org's supported packages. `@koa/bodyparser` ships its own types, so the `@types/koa-bodyparser` peer/dev dependency is dropped. The unused `@types/koa-etag` peer/dev dependency is also removed (psychic imports `@koa/etag`, which self-types; `koa-etag` was never imported).
  - **Breaking (only if you set `psy.set('json', …)`):** the options object is now `@koa/bodyparser`'s, so the error hook is `onError` (was `onerror`) and `ctx.request.body` is typed `unknown` (was `any`). The common limit/type options (`jsonLimit`, `formLimit`, `textLimit`, `xmlLimit`, `enableTypes`, `jsonStrict`, `detectJSON`) are unchanged. Apps that don't configure `json` are unaffected. The publicly-exported options type is now `BodyParserOptions` (derived from the middleware signature), replacing the old `bodyParser.Options` namespace type.

## 3.5.0

- `PackageManager` — used by the CLI to spawn package-manager subprocesses during `sync` (run by `db:migrate`/`db:reset`), generators, and setup commands — now emits correct commands for `bun` and `deno` alongside pnpm/yarn/npm: `run` → `bun run <cmd>` / `deno task <cmd>`; `exec` → `bunx` / `deno run -A npm:<bin>`; `add` → `bun add` / `deno add` (with `npm:` specifier prefixing). The prior `<pm> <cmd>` default fit pnpm/yarn but produced e.g. `deno post-sync`, which Deno reads as a file path (→ "Module not found"), breaking `sync` under Deno. Enables `@rvoh/create-psychic` to scaffold Bun/Deno apps. Requires `@rvoh/dream` ≥ 2.12.0 in the consuming app (its package-manager enum must list bun/deno).

## 3.4.2

Fixes a graceful-shutdown hang in `PsychicServer.stop()`.

- `stop()` previously called `httpServer.close()` without awaiting it and without terminating open sockets, then immediately `await closeAllDbConnections()`. `http.Server.close()` only stops accepting _new_ connections; existing keep-alive sockets (browsers, `fetch` agents, reverse proxies behind a load balancer) stay open and keep their request handlers — and any resources those requests leased, such as database pool clients — alive. `closeAllDbConnections()` → `pool.end()` then blocks until those leased clients are released, which never happens while the sockets are open. In production this could stall a SIGTERM drain until the orchestrator force-kills the process; in feature specs it manifested as an `afterAll` that hangs for the full hook timeout.
- `stop()` now awaits `httpServer.close()` and **gracefully** drains: it immediately calls `httpServer.closeIdleConnections()` (Node ≥ 18.2) to drop only the _idle_ keep-alive sockets that were keeping `close()`'s callback from firing — without aborting in-flight requests — then allows a bounded grace period (`gracefulShutdownTimeoutMillis`, default `10_000`, settable via `stop({ gracefulShutdownTimeoutMillis })`) for active handlers to finish, and only then calls `httpServer.closeAllConnections()` as a last resort so shutdown can never hang forever. The server is fully closed — and in-flight requests have released their pooled resources — _before_ the database connections are torn down, which also eliminates the spurious "driver has already been destroyed" errors. On Node runtimes without `closeIdle/AllConnections` the optional calls no-op and prior behavior is retained. (Initial revision force-closed _all_ sockets immediately, which aborted legitimate in-flight requests on a normal SIGTERM drain — corrected per review to idle-first + bounded grace.)

## 3.4.1

Follows up on the 3.2.0 mass-assignment work by collapsing to a single canonical extractor. The `SECURITY_LEARNINGS_2026-05-12` retrospective concluded that an implicit-allowlist primitive whose safe usage depends on a documented rule is the same shape Rails removed in 2012 — and that the admin-ergonomics steelman (the only argument for keeping it) is structurally covered by the shared `paramSafeColumns` const the generator now emits. Since 3.2.0 shipped only days ago, removing outright rather than carrying a deprecation tag is safe.

- `PsychicController.extractImplicitParams` and the underlying `Params.extractImplicit` static are **removed**. Migrate to `extractParams(Model, [...allowlist])` — the explicit-allowlist form keeps the permitted columns visible at the call site.
- `psy g:resource` / `psy g:controller` scaffolds now emit `this.extractParams(Model, paramSafeColumns)` in **both** admin and non-admin namespaces. The `paramSafeColumns` is a single `DreamParamSafeColumnNames<Model>[]`-typed array declared at the top of the file (alongside `openApiTags`) and referenced from both the `create` and `update` action hints — one editable list per controller instead of duplicated inline arrays at each call site, and no admin/non-admin branch to remember. The explicit model-column type (rather than `as const`) gives autocomplete of valid columns and a compile error on anything not param-safe, directly in the array literal.
- The `--with-extract-params` and `--with-extract-implicit-params` CLI flags on `psy g:resource` are **removed**. With one canonical path there is nothing to override; commander will reject either flag with `error: unknown option`.
- Generated `create` / `update` scaffolds now also narrow the `@OpenAPI` decorator's `requestBody` to the same `paramSafeColumns` const (`requestBody: { only: paramSafeColumns }`). The documented request body and the runtime `extractParams` allowlist track each other from a single edit point — editing the const updates both the params actually accepted and the OpenAPI shape, so they cannot silently diverge.

## 3.4.0

- improvements to `psy g:resource`'s `belongs_to` shorthand

## 3.3.0

- recursive Dream-model-driven request bodies via a nested `for:` sentinel inside `requestBody.combining` / `properties` / `items` — produces an inline object schema derived from the model's param-safe columns, recurses through further `combining`, and is request-only (response shorthand still uses `$serializable` / `$serializer`)
- `OpenAPI.forDream(Model, opts)` helper with column-level type narrowing — `only` / `including` / `required` are constrained at compile time to the columns of the model passed as the first argument; rejects unknown column names

## 3.2.1

- stop injecting `additionalProperties: false` into serializer openapi shapes
- update the router to
- generate routes without trailing slash
- ignore trailing slashes when doing route matching

## 3.2.0

- new `extractParams` and `extractImplicitParams` primitives on `PsychicController` for narrowing untrusted request params before model writes; `paramsFor` is deprecated in favor of these — `extractParams` requires an explicit allowlist at the call site, `extractImplicitParams` reads the model's declared `paramSafeColumns`. `psy g:resource` / `psy g:controller` scaffolds emit one of these by namespace (`extractImplicitParams` for admin-namespaced resources, `extractParams` with a commented-out list of every implicitly-allowed column elsewhere), overridable via `--with-extract-params` / `--with-extract-implicit-params`
- the param merge inside `extractParams` / `extractImplicitParams` builds its accumulator with `Object.create(null)` so user-supplied `__proto__` / `constructor` keys cannot poison the resulting object's prototype chain
- controller `redirect` helpers reject open-redirect targets — only same-origin URLs and explicitly-listed allowed hosts pass; cross-origin attempts throw instead of silently sending a `Location` header to an attacker-controlled URL
- session cookies default to `SameSite=Strict` (was `Lax`); opt back in to `Lax` if your app relies on cross-site link-back flows
- default response headers include `Cross-Origin-Resource-Policy: same-origin`, blocking opaque cross-origin embedding of API responses by default
- `@koa/cors` is no longer mounted when no `cors` options are configured, so a default Psychic app does not advertise permissive CORS unless the developer opts in
- apps with an invalid cookie-encryption key now fail closed at boot in production (previously they booted and failed at runtime the first time a cookie was encrypted, leaving users with mysterious session errors); non-production environments still warn loudly without throwing so onboarding flows are not interrupted
- `path-to-regexp` is pinned to `>=8.4.0` via `pnpm.overrides` to pull in the patched router-DoS fix
- Postgres TLS configuration uses `ssl:` (the deprecated `useSsl:` option has been migrated off internally and should be replaced in app code)
- `delegatedAttribute` covers `optional` / `required` consistently across all OpenAPI inference branches
- OpenAPI diff tooling recognizes oasdiff 1.15's "No breaking changes to report" output
- `launchDevServer` and `OpenApiSpecDiff.compare` throw `LaunchDevServerRequiresDevelopmentOrTest` / `OpenApiSpecDiffRequiresDevelopmentOrTest` when `NODE_ENV` is anything other than `development` or `test`, turning their dev-only contracts into runtime invariants that fail closed for staging-style and unforeseen environments
- `PackageManager.add` / `.run` / `.exec` and `psyCmd` now return `{ command, args }` argv tuples (instead of full shell-form strings) so callers can invoke `DreamCLI.spawn(command, { args })` without shell parsing; generated `cli:sync` initializers and direct callers (Watcher, post-sync, openapi binding generators) updated to use the argv form

## 3.1.3

- gate auto-generated type/schema/OpenAPI sync to `NODE_ENV=test`; `psy sync` and `psy post-sync` no longer regenerate files in development, preventing a stale dev database from clobbering types generated under tests
- fix cli `--only` documentation ('destroy', not 'delete') for resource generator
- resource generator supports `--no-soft-delete` flag

## 3.1.2

- fix ability to specify `$serializableSerializerKey` when specifying `$serializable` in nested custom response shape for a controller action

## 3.1.1

- fix the `setup:sync:openapi-zustand` CLI command so it generates Zustand stores, not just API shapes

## 3.1.0

- fix initializers created by sync setup scripts so they don't use npx
- `optional` option on DreamSerializer `delegatedAttribute` customizes OpenAPI shape of automatically inferred fields to allow `null` (when the model being delegated to may be null, automatically inferred for optional belongs-to associations, but not inferrable for has-one associations)

## 3.0.5

- update @hey-api/openapi-ts

## 3.0.4

- improve dev server startup
- improve CLI documentation
- add `--table-name` option to resource generator

## 3.0.3

- CLI fixes (incorrect description, missing defaults, broken flag)
- Bump vulnerable packages to latest versions
- Don't revert the sync'd changes to types files if post-sync operations fail. This prevents small issues like missing routes for new OpenAPI endpoints from needlessly causing your types files to revert, creating needless confusion in your codebase.

## 3.0.2

- `inspect:controller-hierarchy` CLI command to display the complete controller tree based on inheritance, not directory structure
- `check:controller-hierarchy` CLI command to error if there is a controller hierarchy violation (for CI checks)

## 3.0.1

add case-insensitive header method to PsychicController

## 3.0.0

Replaces Express with [Koa](https://koajs.com/) as the underlying HTTP framework. This is a breaking change that affects middleware, error handling, and several dependencies. For the most part, there are no breaking changes, save small ways in which the error handling mechanisms are defined, in addition to custom middleware that you may have been utilizing. Follow this guide to help bring your app up to date.

- Compiled JSON schema can be automatilly generated from the OpenAPI shape for 2x-5x faster serialization (add `fastJsonStringify: true` to the @OpenAPI decorator options for a controller action)
- Removes the `sanitizeResponseJson` since it is truly unnecessary (see CHANGELOG note for 1.7.0 for why it was introduced)
- Adds the `--model-name` option to the resource generator

### Dependencies

#### Remove

Remove from `dependencies`:

```
express
cors
body-parser (if used separately)
```

Remove from `devDependencies`:

```
@types/express
@types/cors
```

#### Add

Add to `dependencies`:

```
koa
@koa/cors
koa-bodyparser
```

Add to `devDependencies`:

```
@types/koa
@types/koa__cors
@types/koa__router
@types/koa-bodyparser
```

> **Note:** `@koa/router` is a dependency of `@rvoh/psychic` itself -- you do not need to install it directly unless you use it outside of Psychic's router.

If you use Passport.js for authentication, also swap `passport` usage for `koa-passport` and add `koa-session`.

Add to `dependencies`:

```
koa-passport
koa-session
```

Add to `devDependencies`:

```
@types/koa-passport
```

### Middleware

`psy.use()` now expects Koa middleware `(ctx, next)` instead of Express middleware `(req, res, next)`.

Before (Express):

```typescript
psy.use(async (req, res, next) => {
  res.setHeader('X-Custom', 'value')
  next()
})
```

After (Koa):

```typescript
psy.use(async (ctx, next) => {
  ctx.set('X-Custom', 'value')
  await next()
})
```

> **Important:** Always `await next()` in Koa middleware. Forgetting to `await` can cause subtle ordering bugs.

### Route-level middleware

For standard routing, there are no breaking changes. However, for custom route handlers registered directly in your routes file that tapped into express middleware previously must also use Koa conventions. `ctx.body` replaces `res.json()` / `res.send()`.

Before (Express):

```typescript
r.get('health', (req, res) => {
  res.json({ status: 'ok' })
})
```

After (Koa):

```typescript
r.get('health', async ctx => {
  ctx.body = { status: 'ok' }
})
```

If the consumer expects a JSON content type (e.g. supertest's `res.body` parsing), set `ctx.type` explicitly:

```typescript
r.get('health', async ctx => {
  ctx.type = 'json'
  ctx.body = JSON.stringify({ status: 'ok' })
})
```

### `server:error` handler

The `server:error` callback now receives a Koa `ctx` instead of Express `req`/`res`. Use `ctx.headerSent`, `ctx.status`, and `ctx.body`:

```typescript
psy.on('server:error', (err, ctx) => {
  console.error(err)
  if (!ctx.headerSent) {
    ctx.status = 500
    ctx.body = ''
  }
})
```

### `PsychicServer`

- `server.expressApp` is now `server.koaApp` (a `Koa` instance).

### Testing with `@rvoh/psychic-spec-helpers`

Update `@rvoh/psychic-spec-helpers` to `>=3.0.0`, which uses Koa internally. The `specRequest` API is unchanged -- `init`, `get`, `post`, `put`, `patch`, `delete`, and `session` all work the same way.

### Passport.js

Replace `passport` with `koa-passport` and set up `koa-session` in a `server:init:before-middleware` hook (the server is not available during `PsychicApp.init`):

```typescript
import koaSession from 'koa-session'
import passport from 'koa-passport'

psy.on('server:init:before-middleware', server => {
  server.koaApp.keys = ['your-session-secret']
  server.koaApp.use(koaSession({}, server.koaApp))
  server.koaApp.use(passport.initialize())
  server.koaApp.use(passport.session())
})
```

Additionally, when using Passport, in route handlers and controllers, the authenticated user is on `ctx.state.user` instead of `req.user`:

```typescript
// Before (Express)
const user = this.req.user

// After (Koa)
const user = this.ctx.state.user
```

### Controller changes

- `this.req` and `this.res` no longer exist. Use `this.ctx` (a `Koa.Context`) instead.
- HTTP headers are now lowercased: Koa automatically lowercases all HTTP header names. When accessing request headers via `ctx.get()` or `ctx.request.header`, use lowercase header names (e.g., `ctx.get('content-type')` instead of `ctx.get('Content-Type')`). Response headers set via `ctx.set()` will also be lowercased.

### CORS

CORS options are now passed to `@koa/cors` instead of the `cors` Express package. The option shapes are similar but check the [`@koa/cors` docs](https://github.com/koajs/cors) for any differences. Notably, `@koa/cors` accepts functions for `origin` that receive the Koa `ctx` as the argument rather than Express `req`.

## 2.3.9

- `castParam` and `paramsFor` support `time` and `timetz`

## 2.3.8

- add new config option `httpServerOptions`, which enables devs to configure the options provided to the low-level http/https instance that is created and fed to express.

## 2.3.7

- patch issue causing unexpected HTTP methods to fail to resolve during psy sync when they point specifically to the `update` method on a controller.

## 2.3.6

- fix `psy diff:openapi` to exit after completion

## 2.3.5

- patch `psy diff:openapi` to consider filepaths where project root is different from the git root

## 2.3.4

- make ca and rejectUnauthorized args ssl options optional

## 2.3.3

- add missing ca and rejectUnauthorized args to ssl options

## 2.3.2

- fix `castParam` for any valid UUID

## 2.3.1

- move packageManager check to dream application

## 2.3.0

- deprecate `scrollPaginate` options in favor of `cursorPaginate`
- resource controller index actions are generated with the `cursorPaginate` pagination
- resource controller index actions are no longer generated generated with a default ordering since `cursorPaginate` includes a default pagination and UUIDv7 is now supported

## 2.2.1

- resource spec factory for uuid columns should `import { randomUUID } from 'node:crypto'` and compare against UUIDs like datetime and date columns are compared against DateTime and CalendarDate

## 2.2.0

- `psy diff:openapi` with optional `--fail-on-breaking` flag for CI checks to prevent introducing breaking OpenAPI spec changes
- OpenAPI config in `conf/app` now supports `checkDiffs` boolean to specify an OpenAPI spec for breaking change detection
- model and resource generators support alternate casings of `belongs_to` (e.g. `BelongsTo`, `belongsTo`)

## 2.1.0

- add custom AST type builder to create custom types file
- deprecate ability to add custom types to the psychic types file

## 2.0.4

improve CLI command descriptions

## 2.0.3

don't require database to exist when generating code

## 2.0.2

bump glob to close dependabot alerts

## 2.0.1

- stop exporting `pluralize` since it's just a direct export of `pluralize-esm`

## 2.0.0

- namespace package exports
- remove `including` support from `paramsFor`

## 1.14.0

- generated code uses absolute imports
- account for change in Dream in which `Virtual` decorator requires OpenAPI shape
- throw a more detailed error when DreamSerializer.attribute used to render a non-database, non-Virtual decorated property
- fix OpenAPI generated when paginating/scrollPaginating an STI base model
- add `--ignore-errors` option to `pnpm psy sync` so can build complicated OpenAPI shapes and serializers without needing to follow a set order

## 1.13.0

- bump to Dream 1.12.0, which changes DateTime and CalendarDate to throw an exception rather than allowing invalid datetimes/dates

## 1.12.3

- fix setup:sync:openapi-redux and setup:sync:openapi-typescript cli
- include 404 in resource controller spec status code types
- default SameSite header to 'Strict'
- resource controllers generated with the `singular` flag load the resource with `firstOrFail()`, not `.findOrFail(this.castParam('id', 'string'))`

## 1.12.2

- when using `combining` in requestBody for an OpenAPI decorator, it will now override any params brought in through serializable introspection.

## 1.12.1

- increase depth of OpenAPI validation error logs
- fix generated resource controller spec

## 1.12.0

- `scrollPagination` support
- sort client enums when syncing to reduce needless diff churn
- leverage RequestBody in generated resource controller specs

## 1.11.1

- export PsychicLogos
- export colorize

## 1.11.0

- match Dream change from `bypassModelIntegrityCheck` to `bypassDreamIntegrityChecks`
- match Dream change to allow automatic OpenAPI generation from `delegatedAttribute` serialization of associated models
- fix resource controller spec generator missing date and datetime in spec ensuring model owned by another user is not updated
- resource controller spec generator supports array attributes
- generated resource controller spec data type `DreamRequestAttributes`, not `UpdateableProperties`
- call `.toISO()` on all DateTime and CalendarDate properties going into request to conform to types
- only pluralize the route if not designated as `singular`; pluralize before generating controller name so the controller name matches the route in the routes file
- increase depth of inspection during error logging

## 1.10.5

- add "combining" option to requestBody for OpenAPI decorator, enabling you to combine additional openapi fields to the request body, while still leveraging the powerful automatically-generated request body.
- syncing client enums now sync types along with values
- better dev logging

## 1.10.4

Fix issue with rendering incorrect enum descriptions when suppressResponseEnums is set to true and enums are explicitly overridden in the openapi option.

## 1.10.3

- respect `required: false` when generating OpenAPI spec

## 1.10.2

- return 400 instead of throwing error and 500 when there is a column overflow at the database level (let database validation suffice for enforcing data length validation rather than requiring model level validation)

## 1.10.1

- OpenAPI and castParam validation errors are logged only when `NODE_DEBUG=psychic`

## 1.10.0

- remove OpenAPI and Dream validation error response configuration and do not respond with errors (don't introduce such a difference between development and production environments)
- log validation errors in test and dev (not prod to avoid DOS)
- remove distinction between 400 and 422 to block ability of attacker to get feedback on how far into the system their request made it

## 1.9.0

1. Validate params against OpenAPI at the latest possible of:
   a. when the params are accessed
   b. when about to render the action
   This ensures that we return the proper 401/403 response instead of 400 for authenticated endpoints that fail authentication and prevents unauthenticated requests from gaining information about the API

2. Ability to configure whether or not OpenAPI validation errors include detailed information

## 1.8.6

remove dead env variable, now that we are open sourced

## 1.8.5

Do not hard crash when initializing a psychic application when one of the openapi routes is not found for an openapi-decorated controller endpoint. We will continue to raise this exception when building openapi specs, but not when booting up the psychic application, since one can define routes that are i.e. not available in certain environments, and we don't want this to cause hard crashes when our app boots in those environments.

## 1.8.4

- OpenAPI decorator with default 204 status does not throw an exception when passed a Dream model without a `serializers` getter
- OpenAPI decorator that defines an explicit OpenAPI shape for the default status code does not throw an exception when passed a Dream model without a `serializers` getter

## 1.8.3

- don't build openapi when `bypassModelIntegrityCheck: true`

## 1.8.2

- openapi validation properly coerces non-array query params to arrays when validating, since both express and ajv fail to do this under the hood properly. This solves issues where sending up array params with only a single item in them are not treated as arrays.

## 1.8.1

- do not coerce types in ajv when processing request or response bodies during validation. Type coercion will still happen for headers and query params, since they will need to respect the schema type specified in the openapi docuement.

## 1.8.0

- remove unused `clientRoot` config

## 1.7.2

- generate admin routes in routes.admin.ts (requires `routes.admin.ts` next to `routes.ts`)

## 1.7.1

- compute openapi doc during intiialization, rather than problematically reading from a file cache

## 1.7.0

- `sanitizeResponseJson` config to automatically escape `<`, `>`, `&`, `/`, `\`, `'`, and `"` unicode representations when rendering json to satisfy security reviews (e.g., a pentest report recently called this out on one of our applications). For all practical purposes, this doesn't protect against anything (now that we have the `nosniff` header) since `JSON.parse` on the other end restores the original, dangerous string. Modern front end web frameworks already handle safely displaying arbitrary content, so further sanitization generally isn't needed. This version does provide the `sanitizeString` function that could be used to sanitize individual strings, replacing the above characters with string representations of the unicode characters that will survive Psychic converting to json and then parsing that json (i.e.: `<` will end up as the string "\u003c")

- Fix openapi serializer fallback issue introduced in 1.6.3, where we mistakenly double render data that has already been serialized.

## 1.6.4

Raise an exception if attempting to import an openapi file during PsychicApp.init when in production. We will still swallow the exception in non-prod environments so that one can create a new openapi configuration and run sync without getting an error.

## 1.6.3

- castParam accepts raw openapi shapes as type arguments, correctly casting the result to an interface representing the provided openapi shape.

```ts
class MyController extends ApplicationController {
  public index() {
    const myParam = this.castParam('myParam', {
      type: 'array',
      items: {
        anyOf: [{ type: 'string' }, { type: 'number' }],
      },
    })
    myParam[0] // string | number
  }
}
```

- simplify the needlessly-robust new psychic router patterns by making expressApp optional, essentially reverting us back to the same psychic router we had prior to the recent openapi validation changes.

- fallback to serializer specified in openapi decorator before falling back to dream serializer when rendering dreams

## 1.6.2

fix OpenAPI spec generation by DRYing up generation of request and response body

## 1.6.1

fix issue preventing validation fallbacks from properly overriding on OpenAPI decorator calls when explicitly opting out of validation

## 1.6.0

enables validation to be added to both openapi configurations, as well as to `OpenAPI` decorator calls, enabling the developer to granularly control validation logic for their endpoints.

To leverage global config:

```ts
// conf/app.ts
export default async (psy: PsychicApp) => {
  ...

  psy.set('openapi', {
    // ...
    validate: {
      headers: true,
      requestBody: true,
      query: true,
      responseBody: AppEnv.isTest,
    },
  })
}
```

To leverage endpoint config:

```ts
// controllers/PetsController
export default class PetsController {
  @OpenAPI(Pet, {
    ...
    validate: {
      headers: true,
      requestBody: true,
      query: true,
      responseBody: AppEnv.isTest,
    }
  })
  public async index() {
    ...
  }
}
```

This PR additionally formally introduces a new possible error type for 400 status codes, and to help distinguish, it also introduces a `type` field, which can be either `openapi` or `dream` to aid the developer in easily handling the various cases.

We have made a conscious decision to render openapi errors in the exact format that ajv returns, since it empowers the developer to utilize tools which can already respond to ajv errors.

For added flexibility, this PR includes the ability to provide configuration overrides for the ajv instance, as well as the ability to provide an initialization function to override ajv behavior, since much of the configuration for ajv is driven by method calls, rather than simple config.

```ts
// controllers/PetsController
export default class PetsController {
  @OpenAPI(Pet, {
    ...
    validate: {
      ajvOptions: {
        // this is off by default, but you will
        // always want to keep this off in prod
        // to avoid DoS vulnerabilities
        allErrors: AppEnv.isTest,

        // provide a custom init function to further
        // configure your ajv instance before validating
        init: ajv => {
          ajv.addFormat('myFormat', {
            type: 'string',
            validate: data => MY_FORMAT_REGEX.test(data),
          })
        }
      }
    }
  })
  public async index() {
    ...
  }
}
```

## 1.5.5

- ensure that openapi-typescript and typescript are not required dependencies when running migrations with --skip-sync flag

## 1.5.4

- fix issue when providing the `including` argument exclusively to an OpenAPI decorator's `requestBody`

## 1.5.3

- add missing peer dependency for openapi-typescript, allow BIGINT type when generating openapi-typescript bigints

## 1.5.2

- ensure that bigints are converted to number | string when generating openapi-typescript type files

## 1.5.1

- fix issue with enum syncing related to multi-db engine support regression

## 1.5.0

- add support for multiple database engines in dream

## 1.2.3

- add support for the connectionName argument when generating a resource

## 1.2.2

- bump supertest and express-session to close dependabot issues [53](https://github.com/rvohealth/psychic/security/dependabot/53), [56](https://github.com/rvohealth/psychic/security/dependabot/56), and [57](https://github.com/rvohealth/psychic/security/dependabot/57)

## 1.2.1

- add ability to set custom import extension, which will be used when generating new files for your application

## 1.2.0

- update for Dream 1.4.0

## 1.1.11

- 400 is more appropriate than 422 for `DataTypeColumnTypeMismatch`

## 1.1.10

- Don't include deletedAt in generated create/update actions in resource specs since deletedAt is for deleting

- return 422 if Dream throws `NotNullViolation` or `CheckConstraintViolation`

## 1.1.9

- return 422 if dream throws `DataTypeColumnTypeMismatch`, which happens when a dream is saved to the database with data that cannot be inserted into the respective columns, usually because of a type mismatch.

- castParam will now encase params in an array when being explicitly casted as an array type, bypassing a known bug in express from causing arrays with single items in them to be treated as non-arrays.

## 1.1.8

- Tap into CliFileWriter provided by dream to tap into file reversion for sync files, since the auto-sync function in psychic can fail and leave your file tree in a bad state.

## 1.1.7

- Add support for middleware arrays, enabling express plugins like passport

## 1.1.6

- fix regression caused by missing --schema-only option in psychic cli

## 1.1.5

- pass packageManager through to dream, now that it accepts a packageManager setting.
- update dream shadowing within psychic application initialization to take place after initializers and plugins are processed, so that those initializers and plugins have an opportunity to adjust the settings.

## 1.1.4

- fix regressions to redux bindings caused by default openapi path location changes
- resource generator can handle prefixing slashes

## 1.1.3

- fix more minor issues with redux openapi bindings

## 1.1.2

- Fix various issues with openapi redux bindings
- raise hard exception if accidentally using openapi route params in an expressjs route path

## 1.1.1

Fix route printing regression causing route printouts to show the path instead of the action

## v1.1.0

Provides easier access to express middleware by exposing `PsychicApp#use`, which enables a developer to provide express middleware directly through the psychcic application, without tapping into any hooks.

```ts
psy.use((_, res) => {
  res.send(
    'this will be run after psychic middleware (i.e. cors and bodyParser) are processed, but before routes are processed',
  )
})
```

Some middleware needs to be run before other middleware, so we expose an optional first argument which can be provided so explicitly send your middleware into express at various stages of the psychic configuration process. For example, to inject your middleware before cors and bodyParser are configured, provide `before-middleware` as the first argument. To initialize your middleware after the psychic default middleware, but before your routes have been processed, provide `after-middleware` as the first argument (or simply provide a callback function directly, since this is the default). To run after routes have been processed, provide `after-routes` as the first argument.

```ts
psy.use('before-middleware', (_, res) => {
  res.send('this will be run before psychic has configured any default middleware')
})

psy.use('after-middleware', (_, res) => {
  res.send('this will be run after psychic has configured default middleware')
})

psy.use('after-routes', (_, res) => {
  res.send('this will be run after psychic has processed all the routes in your conf/routes.ts file')
})
```

Additionally, a new overload has been added to all CRUD methods on the PsychicRouter class, enabling you to provide RequestHandler middleware directly to psychic, like so:

```ts
// conf/routes.ts

r.get('helloworld', (req, res, next) => {
  res.json({ hello: 'world' })
})
```
