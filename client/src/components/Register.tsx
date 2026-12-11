import React, { useState } from 'react';
import { Form, Input, Button, Card, Typography, Space, Alert } from 'antd';
import { UserOutlined, LockOutlined, MailOutlined } from '@ant-design/icons';
import { useAuth } from '../contexts/AuthContext';
import { RegisterRequest } from '../interfaces/User';

const { Title, Text } = Typography;

interface RegisterProps {
  onSwitchToLogin?: () => void;
}

const Register: React.FC<RegisterProps> = ({ onSwitchToLogin }) => {
  const [form] = Form.useForm();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { register } = useAuth();

  const handleSubmit = async (values: RegisterRequest) => {
    setLoading(true);
    setError(null);

    try {
      await register(values);
      // После успешной регистрации, контекст перенаправит пользователя
    } catch (error: any) {
      console.error('Ошибка регистрации:', error);
      const errorMessage = error.response?.data?.message || 'Ошибка регистрации. Попробуйте еще раз.';
      setError(errorMessage);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="auth-form">
      <Card variant="borderless" styles={{ body: { padding: 0 } }}>
        <Space direction="vertical" size="large" style={{ width: '100%' }}>
          <Title level={2} style={{ margin: 0 }}>
            Регистрация
          </Title>

          {error && <Alert message={error} type="error" showIcon closable onClose={() => setError(null)} />}

          <Form form={form} layout="vertical" onFinish={handleSubmit} size="large">
            <Form.Item
              name="username"
              rules={[
                { required: true, message: 'Пожалуйста, введите имя пользователя' },
                { min: 3, message: 'Имя пользователя должно содержать минимум 3 символа' },
                { max: 50, message: 'Имя пользователя не должно превышать 50 символов' },
                {
                  pattern: /^[a-zA-Z0-9_]+$/,
                  message: 'Имя пользователя может содержать только буквы, цифры и подчеркивание',
                },
              ]}
            >
              <Input
                prefix={<UserOutlined />}
                aria-label="Имя пользователя"
                placeholder="Имя пользователя"
                autoComplete="username"
              />
            </Form.Item>

            <Form.Item
              name="email"
              rules={[
                { required: true, message: 'Пожалуйста, введите email' },
                { type: 'email', message: 'Пожалуйста, введите корректный email' },
              ]}
            >
              <Input prefix={<MailOutlined />} aria-label="Email" placeholder="Email" autoComplete="email" />
            </Form.Item>

            <Form.Item
              name="password"
              rules={[
                { required: true, message: 'Пожалуйста, введите пароль' },
                { min: 6, message: 'Пароль должен содержать минимум 6 символов' },
              ]}
            >
              <Input.Password
                prefix={<LockOutlined />}
                aria-label="Пароль"
                placeholder="Пароль"
                autoComplete="new-password"
              />
            </Form.Item>

            <Form.Item
              name="confirmPassword"
              dependencies={['password']}
              rules={[
                { required: true, message: 'Пожалуйста, подтвердите пароль' },
                ({ getFieldValue }) => ({
                  validator(_, value) {
                    if (!value || getFieldValue('password') === value) {
                      return Promise.resolve();
                    }
                    return Promise.reject(new Error('Пароли не совпадают'));
                  },
                }),
              ]}
            >
              <Input.Password
                prefix={<LockOutlined />}
                aria-label="Подтвердите пароль"
                placeholder="Подтвердите пароль"
                autoComplete="new-password"
              />
            </Form.Item>

            <Form.Item>
              <Button type="primary" htmlType="submit" loading={loading} block size="large">
                Зарегистрироваться
              </Button>
            </Form.Item>
          </Form>

          <div style={{ textAlign: 'center' }}>
            <Text type="secondary">
              Уже есть аккаунт?{' '}
              <Button type="link" onClick={onSwitchToLogin}>
                Войти
              </Button>
            </Text>
          </div>
        </Space>
      </Card>
    </div>
  );
};

export default Register;
