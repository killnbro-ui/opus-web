import { onRequestGet as __api_home_js_onRequestGet } from "E:\\OPUS WEB WPA\\functions\\api\\home.js"
import { onRequestOptions as __api_home_js_onRequestOptions } from "E:\\OPUS WEB WPA\\functions\\api\\home.js"
import { onRequestGet as __api_lyrics_js_onRequestGet } from "E:\\OPUS WEB WPA\\functions\\api\\lyrics.js"
import { onRequestOptions as __api_lyrics_js_onRequestOptions } from "E:\\OPUS WEB WPA\\functions\\api\\lyrics.js"
import { onRequestGet as __api_next_js_onRequestGet } from "E:\\OPUS WEB WPA\\functions\\api\\next.js"
import { onRequestOptions as __api_next_js_onRequestOptions } from "E:\\OPUS WEB WPA\\functions\\api\\next.js"
import { onRequestGet as __api_search_js_onRequestGet } from "E:\\OPUS WEB WPA\\functions\\api\\search.js"
import { onRequestOptions as __api_search_js_onRequestOptions } from "E:\\OPUS WEB WPA\\functions\\api\\search.js"
import { onRequestGet as __api_stream_js_onRequestGet } from "E:\\OPUS WEB WPA\\functions\\api\\stream.js"
import { onRequestOptions as __api_stream_js_onRequestOptions } from "E:\\OPUS WEB WPA\\functions\\api\\stream.js"

export const routes = [
    {
      routePath: "/api/home",
      mountPath: "/api",
      method: "GET",
      middlewares: [],
      modules: [__api_home_js_onRequestGet],
    },
  {
      routePath: "/api/home",
      mountPath: "/api",
      method: "OPTIONS",
      middlewares: [],
      modules: [__api_home_js_onRequestOptions],
    },
  {
      routePath: "/api/lyrics",
      mountPath: "/api",
      method: "GET",
      middlewares: [],
      modules: [__api_lyrics_js_onRequestGet],
    },
  {
      routePath: "/api/lyrics",
      mountPath: "/api",
      method: "OPTIONS",
      middlewares: [],
      modules: [__api_lyrics_js_onRequestOptions],
    },
  {
      routePath: "/api/next",
      mountPath: "/api",
      method: "GET",
      middlewares: [],
      modules: [__api_next_js_onRequestGet],
    },
  {
      routePath: "/api/next",
      mountPath: "/api",
      method: "OPTIONS",
      middlewares: [],
      modules: [__api_next_js_onRequestOptions],
    },
  {
      routePath: "/api/search",
      mountPath: "/api",
      method: "GET",
      middlewares: [],
      modules: [__api_search_js_onRequestGet],
    },
  {
      routePath: "/api/search",
      mountPath: "/api",
      method: "OPTIONS",
      middlewares: [],
      modules: [__api_search_js_onRequestOptions],
    },
  {
      routePath: "/api/stream",
      mountPath: "/api",
      method: "GET",
      middlewares: [],
      modules: [__api_stream_js_onRequestGet],
    },
  {
      routePath: "/api/stream",
      mountPath: "/api",
      method: "OPTIONS",
      middlewares: [],
      modules: [__api_stream_js_onRequestOptions],
    },
  ]