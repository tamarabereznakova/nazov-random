export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen items-center justify-center p-6">
      <div className="w-full max-w-sm">
        <div className="mb-8 text-center">
          <h1 className="text-xl font-semibold tracking-tight">Learning Platform</h1>
          <p className="mt-1 text-sm text-neutral-500">
            Courses, AI knowledge base and learning modules
          </p>
        </div>
        {children}
      </div>
    </div>
  );
}
