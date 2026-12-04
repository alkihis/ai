// `@ai-sdk/provider` imports two types from `json-schema`, which ships no
// declarations and is not a dependency of this package. Without them,
// checking the declarations of our dependencies stops there.
declare module 'json-schema' {
  export interface JSONSchema7 {
    [keyword: string]: unknown;
  }
  export type JSONSchema7Definition = JSONSchema7 | boolean;
}
