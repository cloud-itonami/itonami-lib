import { createRoot } from "react-dom/client";
import { OsdkProvider } from "@osdk/react";
import { OsdkThemeProvider } from "@osdk/react-components/experimental/theme";
import { createMockClient } from "./mock-client";
import { Review } from "./Review";
import "./theme.css";

const client = createMockClient();

createRoot(document.getElementById("root")!).render(
  <OsdkProvider client={client}>
    <OsdkThemeProvider defaultTheme="system">
      <Review />
    </OsdkThemeProvider>
  </OsdkProvider>,
);
