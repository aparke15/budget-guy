/** What both sign-in screens say about an email address that can't be one, and what the server's refusal of one becomes. */
export const BAD_EMAIL = "that email address doesn't look right."

/**
 * Whether what was typed could be an email address: something, an @, something, a dot, something.
 * It's checked before a code is asked for, so a slip never reaches the server. It catches a slip,
 * not every wrong address: a typo that still looks like one gets sent.
 */
export const looksLikeEmail = (text: string): boolean => /^\S+@\S+\.\S+$/.test(text.trim())
