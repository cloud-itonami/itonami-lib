// SPDX-License-Identifier: AGPL-3.0-or-later OR Apache-2.0
// JUN-1815. The evidence is tied to the pre-change revisions. No runtime authority.
export const currentReality = {
  goal: "本人が選んだ判断を、許可したアプリと端末で同じ根拠からたどれる",
  observations: [
    {
      id: "local-slot",
      ref: "cloud-itonami/itonami@e710f5e:src/lib/personal-vault.ts#unlock",
      fact: "本人の CRT の入口は WebView の localStorage 内にある",
    },
    {
      id: "app-bound",
      ref: "cloud-itonami/itonami-lib@2e267cd:src/osdk-host/in-process-foundry.ts#524",
      fact: "既存の暗号化ストアは appScope と storeId をモデル単位に束縛する",
    },
    {
      id: "separate-query",
      ref: "network-awai/app-itonami-yataverse@dca4252:src/ontology-sql.mts#executeSql",
      fact: "SQL は指定したスナップショットを照会する",
    },
  ],
  edges: [
    ["local-slot", "device-invisible", "別端末には同じ参照がない"],
    ["app-bound", "app-invisible", "別スコープで正しく復号を拒否する"],
    ["app-invisible", "split-basis", "照会対象がアプリ境界で分かれる"],
    ["device-invisible", "split-basis", "利用者が同じでも同じ版を指定できない"],
    [
      "split-basis",
      "partial-crt",
      "他の経路で記録した判断がツリーから漏れる可能性がある",
    ],
    ["separate-query", "partial-crt", "許可された事実の共通の版が必要"],
  ],
  hypotheses: ["partial-crt"],
  conflict: [
    "別のアプリからも事実を参照する",
    "アプリや中継先に本人鍵を渡さない",
  ],
  drum: "split-basis",
  buffer: "本人の端末で検証済みの暗号化パックと親の照合値",
  rope: [
    "本人が鍵を開く",
    "発行元と許可された集合を固定",
    "端末内で検証・照会",
    "転送の都度に同意",
  ],
  future: [
    "同一の版と権限なら同じ枝とスコア",
    "許可が違う場合は照会より先に集合を分離",
  ],
  negativeBranches: [
    "古い版の再送と並行更新は置換を拒否",
    "旧形式は保存する",
    "失効は開いている権限にも適用する",
    "既に渡ったコピーの回収は保証しない",
  ],
  order: [
    "P0 鍵・改変・権限・失効の検証",
    "P1 共有記録・SQL・Foundry 読戻し",
    "P2 Genjitsu と Manimani の記録と可視化",
    "P3 別端末で許可と拒否を再検証",
  ],
} as const;

export const graphContract = {
  schema: "itonami.user-graph.v1",
  scope: "itonami-user",
  ontology: "itonami-user-graph",
  record: "UserRecord",
  collection: "life.crt",
  revision: "sha256:car",
  actions: ["put-user-record", "commit-user-graph"],
  modes: ["VALIDATE_ONLY", "VALIDATE_AND_EXECUTE"],
  sql: "/api/v2/sqlQueries/executeOntology?preview=true",
  transfer: "kotoba.app.client-runtime.v1/each-operation",
  denied: [
    "key-export-to-app",
    "plaintext-relay",
    "silent-merge",
    "implicit-grant",
  ],
} as const;
