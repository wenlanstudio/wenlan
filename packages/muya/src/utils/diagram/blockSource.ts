/**
 * Chart/wavedrom block bodies are JavaScript fragments, not JSON: they carry
 * comments, a `config = { ... }` assignment, single quotes and trailing commas.
 * The reader relaxes exactly those surface forms into valid JSON.
 *
 * Implementation lives in @wenlanstudio/quiz-spec so muya, md2slides and quiz
 * cards share one leniency contract. A third-party plugin's
 * `// ==BlockCodeConfig==` header is deliberately NOT supported — those options
 * were never Typora-standard syntax and are gone from the product.
 */

export { parseJsonBlock, relaxJson, stripAssignment } from '@wenlanstudio/quiz-spec';
