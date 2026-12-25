/* Вместо next/cache: какие страницы действие попросило обновить. */
export const revalidated = new Set<string>()

export function revalidatePath(path: string) {
  revalidated.add(path)
}
