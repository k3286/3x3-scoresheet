package jp.k3286.scoresheet3x3

/**
 * AdMob の ID はここ一箇所にまとめる。
 *
 * 現在は Google 公式のテスト ID（動作確認用）。
 * 本番 ID が発行されたら、この2つの定数を差し替えるだけでよい
 * （AndroidManifest.xml の APPLICATION_ID はビルド時に
 * tools/prepare_ads.py がこのファイルから読み取って埋め込む）。
 *
 * ※本番 ID 未設定（テスト ID）のまま Play へ提出しないこと。
 */
object AdMobIds {
    // AdMob アプリID（テスト用。本番発行後に差し替え）
    const val APPLICATION_ID = "ca-app-pub-3940256099942544~3347511713"

    // バナー広告ユニットID（テスト用。本番発行後に差し替え）
    const val BANNER_UNIT_ID = "ca-app-pub-3940256099942544/6300978111"
}
