/* Вместо @vercel/blob: какие файлы действие удалило из хранилища. */
export const deleted: string[] = []

export async function del(pathname: string) {
  deleted.push(pathname)
}
