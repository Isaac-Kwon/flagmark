// Every kind's panel view (jobView.ts registerJobView). The AI panel window imports this up front; owner windows
// load it on demand when the dock first shows jobs (AiPanel.tsx ensureViews).
import "../kinds/polishView";
import "../kinds/askView";
import "../kinds/translateView";
import "../kinds/checkView";
import "../kinds/draftView";
