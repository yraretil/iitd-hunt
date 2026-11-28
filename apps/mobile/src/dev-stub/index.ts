/**
 * Release replacement for `src/dev`. Metro resolves `@dev-tools` here when the
 * build-time flag is absent or NODE_ENV is production, so no developer UI or
 * strings are compiled into the shipping bundle.
 */
export {}
