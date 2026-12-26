import { NextResponse } from 'next/server'
import { handleUpload, type HandleUploadBody } from '@vercel/blob/client'
import { getCurrentUser } from '@/lib/auth'
import {
  ALLOWED_CONTENT_TYPES,
  FILE_FOLDERS,
  isStoredPath,
  MAX_FILE_BYTES,
  MAX_SCREENSHOT_BYTES,
  type FileFolder,
} from '@/lib/files'
import { can, type Right } from '@/lib/roles'

/** Кто грузит в какую папку. */
const FOLDER_RIGHT: Record<FileFolder, Right> = {
  contracts: 'contracts.write',
  bookings: 'materials.upload',
  formats: 'catalog.write',
  logos: 'clients.write',
  facts: 'facts.write',
  costs: 'costs.write',
  documents: 'documents.write',
}

/**
 * Токен для загрузки файла из браузера прямо в приватный Blob — так нет
 * лимита функции в 4,5 МБ. Сотрудник грузит туда, что вправе менять,
 * рекламодатель — только материалы своих броней, агентство — ничего.
 */
export async function POST(request: Request) {
  let body: HandleUploadBody
  try {
    body = (await request.json()) as HandleUploadBody
  } catch {
    return NextResponse.json({ error: 'Неверный запрос' }, { status: 400 })
  }

  try {
    const result = await handleUpload({
      body,
      request,
      onBeforeGenerateToken: async (pathname) => {
        const user = await getCurrentUser()
        // Агентство только смотрит, хотя права у него — рекламодателя.
        const folders = user?.isAgency
          ? []
          : FILE_FOLDERS.filter((f) => can(user, FOLDER_RIGHT[f]))
        if (!folders.length) throw new Error('Нет прав на загрузку файлов')
        if (!isStoredPath(pathname, folders)) {
          throw new Error('Недопустимый путь файла')
        }
        // Логотипы и скриншоты — только картинки.
        const logo = pathname.startsWith('logos/')
        const image = logo || pathname.startsWith('facts/')
        return {
          allowedContentTypes: image ? ['image/*'] : ALLOWED_CONTENT_TYPES,
          maximumSizeInBytes: logo
            ? 5 * 1024 * 1024
            : image
              ? MAX_SCREENSHOT_BYTES
              : MAX_FILE_BYTES,
          // Одинаковые имена файлов не перезаписывают друг друга.
          addRandomSuffix: true,
        }
      },
    })
    return NextResponse.json(result)
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Не удалось начать загрузку'
    return NextResponse.json({ error: message }, { status: 400 })
  }
}
