package jp.k3286.scoresheet3x3

/**
 * AdMob の ID はここ一箇所にまとめる。
 *
 * 本番 ID 設定済み（2026-12-27 登録）。
 * AndroidManifest.xml の APPLICATION_ID はビルド時に
 * tools/prepare_ads.py がこのファイルから読み取って埋め込む。
 */
object AdMobIds {
    // AdMob アプリID（本番）
    const val APPLICATION_ID = "ca-app-pub-9693378212132122~2101029939"

    // バナー広告ユニットID（本番）
    const val BANNER_UNIT_ID = "ca-app-pub-9693378212132122/7983435677"
}
