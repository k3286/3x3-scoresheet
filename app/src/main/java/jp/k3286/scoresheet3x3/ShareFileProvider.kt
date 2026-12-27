package jp.k3286.scoresheet3x3

import android.content.ContentProvider
import android.content.ContentValues
import android.database.Cursor
import android.database.MatrixCursor
import android.provider.OpenableColumns
import android.net.Uri
import android.os.ParcelFileDescriptor
import java.io.File
import java.io.FileNotFoundException

/**
 * 共有用の一時ファイル（cacheDir/share/<時刻>/<ファイル名>）だけを公開する
 * 最小のプロバイダ（androidx FileProvider に依存しない自前実装。
 * かんたん作戦ボードと同じ方式）。
 * URI 形式: content://<package>.fileprovider/share/<時刻>/<ファイル名>
 */
class ShareFileProvider : ContentProvider() {

    override fun onCreate(): Boolean = true

    override fun getType(uri: Uri): String =
        when (uri.lastPathSegment?.substringAfterLast('.', "")?.lowercase()) {
            "png" -> "image/png"
            "jpg", "jpeg" -> "image/jpeg"
            "pdf" -> "application/pdf"
            "json" -> "application/json"
            else -> "application/octet-stream"
        }

    private fun resolveFile(uri: Uri): File {
        val ctx = context ?: throw FileNotFoundException("context がありません")
        val segments = uri.pathSegments
        if (segments.size != 3 || segments[0] != "share") {
            throw FileNotFoundException("不正な URI: $uri")
        }
        val dirName = segments[1]
        val name = segments[2]
        if (dirName.contains("/") || dirName.contains("..") ||
            name.contains("/") || name.contains("..")
        ) {
            throw FileNotFoundException("不正なファイル名: $name")
        }
        val file = File(File(File(ctx.cacheDir, "share"), dirName), name)
        if (!file.exists()) throw FileNotFoundException("ファイルがありません: $name")
        return file
    }

    override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor =
        ParcelFileDescriptor.open(resolveFile(uri), ParcelFileDescriptor.MODE_READ_ONLY)

    override fun query(
        uri: Uri, projection: Array<out String>?, selection: String?,
        selectionArgs: Array<out String>?, sortOrder: String?
    ): Cursor {
        // 共有先（LINE等）がファイル名・サイズを問い合わせることがある。
        // null を返すと無言で失敗する共有先があるため、実値を返す。
        val name = uri.lastPathSegment ?: ""
        val file = try { resolveFile(uri) } catch (e: Exception) { null }
        val cursor = MatrixCursor(
            arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE)
        )
        cursor.addRow(arrayOf(name, file?.length() ?: 0L))
        return cursor
    }

    override fun insert(uri: Uri, values: ContentValues?): Uri? = null

    override fun delete(uri: Uri, selection: String?, selectionArgs: Array<out String>?): Int = 0

    override fun update(
        uri: Uri, values: ContentValues?, selection: String?,
        selectionArgs: Array<out String>?
    ): Int = 0
}
