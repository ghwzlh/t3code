import { type M, msg, part, plural } from "gt-i18n";

export function toolCountLabel(count: number, resolve: M): string {
  return resolve(
    msg`${plural(
      { count },
      {
        one: part`Used ${{ count }} tool`,
        other: part`Used ${{ count }} tools`,
      },
    )}`,
  );
}
