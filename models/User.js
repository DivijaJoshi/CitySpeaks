import validator from 'validator';
import mongoose from 'mongoose';
import bcrypt from 'bcrypt';

const userSchema = mongoose.Schema(
    {
        name: {
            type: String,
            required: [true, 'Name is required'],
            trim: true,
            match: [/^[A-Za-z ]+$/, 'Name should only contain alphabets and space'],
            maxLength: 25,
        },
        email: {
            type: String,
            required: [true, 'Email is required'],
            unique: true,
            lowercase: true,
            trim: true,
            validate: [validator.isEmail, 'Invalid Email'],
        },
        password: {
            type: String,
            required: [true, 'Password is required'],
            select: false,
            validate: [
                validator.isStrongPassword,
                'Password should be longer than 8 characters, must include a lowercase,uppercase and a number',
            ],
        },
        role: {
            type: String,
            default: 'user',
            enum: ['user', 'admin', 'superadmin'],
            required: [true, 'Role is required'],
        },
        domain: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Domain',
            default: null,
        },
    },
    { timestamps: true },
);

userSchema.pre('save', async function () {
    const user = this;
    if (!user.isModified('password')) return;
    user.password = await bcrypt.hash(user.password, 10);
});

export default mongoose.model('User', userSchema);
