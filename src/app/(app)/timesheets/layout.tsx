import { Suspense } from "react";
import { booksContext } from "@/lib/books";
import { BooksNav } from "@/components/books/books-nav";

export default async function TimesheetsLayout({ children }: { children: React.ReactNode }) {
  const { entities } = await booksContext();
  return (
    <div>
      <Suspense>
        <BooksNav entities={entities} />
      </Suspense>
      {children}
    </div>
  );
}
