import { formatTime, StatusBadge } from './admin-shell';
import { Empty, Table, Td, Th } from './admin-ui';

export interface JobRow {
    id: string;
    kind: string;
    status: string;
    attempts: number;
    lastError: string | null;
    createdAt: string;
    updatedAt: string;
}

export function JobTable({ jobs }: { jobs: JobRow[] }) {
    if (jobs.length === 0) {
        return <Empty>Belum ada Job.</Empty>;
    }

    return (
        <Table>
            <thead>
                <tr>
                    <Th>Jenis</Th>
                    <Th>Status</Th>
                    <Th>Percobaan</Th>
                    <Th>Error</Th>
                    <Th>Dibuat</Th>
                    <Th>Diperbarui</Th>
                </tr>
            </thead>
            <tbody>
                {jobs.map((job) => (
                    <tr key={job.id}>
                        <Td className="font-mono text-[11.5px] text-zinc-300">{job.kind}</Td>
                        <Td>
                            <StatusBadge status={job.status} />
                        </Td>
                        <Td className="tabular-nums">{job.attempts}</Td>
                        <Td className="max-w-[320px] truncate text-red-400">{job.lastError ?? '—'}</Td>
                        <Td className="text-zinc-500">{formatTime(job.createdAt)}</Td>
                        <Td className="text-zinc-500">{formatTime(job.updatedAt)}</Td>
                    </tr>
                ))}
            </tbody>
        </Table>
    );
}
