import { Hourglass, NotebookPen, Sparkles, PanelsTopLeft } from 'lucide-react';

export const features = [
  {
    title: '日記に何を書けばいいか迷う',
    body: '「今日、良かったこと」「今日、少し後悔していること」「明日、大切にしたいこと」。毎晩同じ3つの問いに、短い言葉で答えます。書く時間に合わせてリマインダーも設定できます。',
    example: '朝の散歩が気持ちよかった。夜は動画を見すぎた。明日は早めに寝よう。',
    icon: NotebookPen, screen: 'diary-01', alt: '3つの問いに短い言葉で答えた日記の例',
    slug: 'diary-3-questions', link: '3つの問いの記入例を見る',
  },
  {
    title: '決めたことを翌朝には忘れてしまう',
    body: 'ウィジェットの「今日大切に」を選ぶと、昨日の「明日、大切にしたいこと」がスマホの画面に届きます。夜の日記に書いた自分の言葉が、朝のリマインダーになります。',
    example: '「お昼は外を歩こう」。スマホを開いたとき、昨夜の自分の言葉が目に入る。',
    icon: PanelsTopLeft, screen: 'widget-home-screen', alt: 'ホーム画面に配置したPivotLogのウィジェット',
    slug: 'life-countdown-widget', link: 'ウィジェットの設定方法を見る',
  },
  {
    title: '忙しいのに、何に時間を使ったか思い出せない',
    body: '生年月日と自分で決めた目標寿命から、人生の残り時間と経過した割合を表示します。限りある日数を眺めたら、今日の時間の使い方を日記で振り返ってみましょう。',
    example: '今週、家族とゆっくり話せたのはいつだろう。今日は一緒に夕飯を食べよう。',
    icon: Hourglass, screen: 'hero-home-screen', alt: '残り日数と人生の進捗を表示したホーム画面',
    slug: 'life-countdown-app', link: '寿命カウントダウンの使い方を読む',
  },
  {
    title: '日記を書いても、読み返す時間がない',
    body: 'AIが日記を読み、繰り返し出てくる話題や日々の変化をまとめます。「今日の気づき」と週間ふりかえりは無料枠で試せます。Premiumでは月間レポートも読めます。',
    example: '散歩をした日は「気持ちに余裕があった」と何度も書いていた。来週も朝に歩いてみよう。',
    icon: Sparkles, screen: 'ai-review-screen', alt: '成長と課題をまとめた月間レポートの例',
  },
];
