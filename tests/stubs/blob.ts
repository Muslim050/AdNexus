/* Вместо @vercel/blob: какие файлы действие удалило из хранилища. */
export const deleted: string[] = []

/** Файл есть всегда; в ответе — его путь. */
export const get = async (pathname: string) => ({
  statusCode: 200,
  stream: pathname,
  headers: new Headers(),
  blob: { contentType: 'image/png', size: pathname.length },
})

export async function del(pathname: string) {
  deleted.push(pathname)
}
