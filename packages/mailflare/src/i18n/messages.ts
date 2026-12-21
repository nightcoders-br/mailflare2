import type enMessages from "./messages/en.json";

type MessageTree<T> = {
    [K in keyof T]: T[K] extends string ? string : MessageTree<T[K]>;
};

export type Messages = MessageTree<typeof enMessages>;
