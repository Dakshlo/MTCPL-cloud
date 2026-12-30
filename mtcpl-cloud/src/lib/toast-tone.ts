/**
 * Is this message a refusal? Server actions answer through ?toast=, good
 * news and bad alike, and "Not saved" beside a green tick reads as saved.
 */
export const isRefusal = (message: string) =>
  /^(not |could not|only |already |missing |row not|nothing |everyone in |some people |that advance is already|this person is not|this batch (changed|is already|was deleted)|the bank file (for|is already)|employee saved, but)/i.test(message.trim());
