import validator from 'validator';
import mongoose from 'mongoose';
// const domains=['general','defence','home affairs','healthcare','agriculture','finance','external affairs','urban affairs','industries']

const domainSchema = mongoose.Schema(
    {
        name: {
            type: String,
            required: [true, 'Domain name is required'],
            unique: true,
            validate: {
                validator: (value) => {
                    return validator.isLength(value, { min: 3, max: 25 });
                },
                message: 'Domain name should be between 3 and 25 characters',
            },
        },
        description: {
            type: String,
            required: [true, 'Domain Description is required'],
            validate: {
                validator: (value) => {
                    return validator.isLength(value, { min: 8 });
                },
                message: 'Description should be longer than 8 characters',
            },
        },
    },
    { timestamps: true },
);

export default mongoose.model('Domain', domainSchema);
