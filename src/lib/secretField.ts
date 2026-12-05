/**
 * The props for a field that takes a secret the visitor pastes (a GitHub
 * token, a moderator code): shown as dots (the `secret` class), but not a
 * password field. A password field made the browser offer to save the token
 * after Connect and then fill it back in on the next visit, where the page
 * can't read a filled-in value until the visitor touches the page, so the
 * field looked filled while Connect stayed greyed out. The data- attributes
 * ask the common password-manager extensions to leave it alone too.
 */
export const SECRET_FIELD = {
  type: 'text',
  autoComplete: 'off',
  autoCapitalize: 'off',
  autoCorrect: 'off',
  spellCheck: false,
  'data-1p-ignore': '',
  'data-lpignore': 'true',
  'data-bwignore': 'true',
  'data-form-type': 'other',
} as const
