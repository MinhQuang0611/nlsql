import { useEffect } from 'react';
import SimpleLayout from '@/components/layouts/SimpleLayout';

export interface AdminStat {
  label: string;
  value: React.ReactNode;
  tone?: 'brand' | 'green' | 'blue' | 'purple' | 'gray';
}

interface Props {
  icon: React.ReactNode;
  title: string;
  subtitle?: React.ReactNode;
  stats?: AdminStat[];
  extra?: React.ReactNode;
  children: React.ReactNode;
}

// Khung chung của các trang quản trị tri thức: đầu trang có biểu tượng, tiêu đề, mô tả, ô số liệu; màu theo
// styles/components/kb-admin.less. Popup / danh sách thả xuống vẽ ngoài trang (gắn vào body) nên khi trang mở thì gắn
// class kb-admin-body lên body để chúng ăn cùng màu. (ConfigProvider bị undefined khi server dựng trang ở dự án này.)
export default function AdminPage({ icon, title, subtitle, stats, extra, children }: Props) {
  useEffect(() => {
    document.body.classList.add('kb-admin-body');
    return () => document.body.classList.remove('kb-admin-body');
  }, []);
  return (
    <SimpleLayout>
      <>
        <div className="kb-admin">
          <div className="kb-admin__inner">
            <div className="kb-admin__hero">
              <div className="kb-admin__icon">{icon}</div>
              <div className="kb-admin__heading">
                <div className="kb-admin__title">{title}</div>
                {subtitle && <div className="kb-admin__subtitle">{subtitle}</div>}
              </div>
              {stats && stats.length > 0 && (
                <div className="kb-admin__stats">
                  {stats.map((s) => (
                    <div key={s.label} className={`kb-stat kb-stat--${s.tone || 'gray'}`}>
                      <div className="kb-stat__value">{s.value}</div>
                      <div className="kb-stat__label">{s.label}</div>
                    </div>
                  ))}
                </div>
              )}
              {extra}
            </div>
            {children}
          </div>
        </div>
      </>
    </SimpleLayout>
  );
}
